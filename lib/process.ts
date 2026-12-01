import { now } from './clock';
import { getDb, type Queryable } from './db';
import { AiUnavailable, classifyReply } from './classify';
import * as mail from './emails';
import { queueEmails } from './outbox';
import { applyClassification, type GuestPatch } from './rules';
import type { Guest, Message, Run } from './types';

const COLUMNS: Record<string, string> = {
  state: '', plus_ones: '::int', yes_at: '::timestamptz', do_not_email: '::boolean', clarification_sent: '::boolean',
  dietary: '::text::jsonb', last_reply_at: '::timestamptz',
};

export async function updateGuest(q: Queryable, id: string, patch: GuestPatch) {
  const sets: string[] = [];
  const params: any[] = [id];
  for (const [k, cast] of Object.entries(COLUMNS)) {
    if (!(k in patch)) continue;
    let v: any = (patch as any)[k];
    if (k === 'dietary') v = JSON.stringify(v);
    else if (v instanceof Date) v = v.toISOString();
    params.push(v);
    sets.push(`${k} = $${params.length}${cast}`);
  }
  if (sets.length) await q.query(`UPDATE guests SET ${sets.join(', ')} WHERE id = $1`, params);
}

/**
 * Classify and apply every queued inbound reply, oldest first, per guest in order.
 * Gemini trouble leaves the reply queued (retried next tick); after 3 attempts, or when close is <2 min away, the
 * keyword fallback is used. `forceFallback` is used at close so nothing is left unprocessed.
 */
export async function processPending(opts: { runId?: string; forceFallback?: boolean } = {}): Promise<{ processed: number; deferred: number }> {
  const db = getDb();
  const rows = await db.query<Message>(
    `SELECT * FROM messages WHERE direction='in' AND status='queued' AND guest_row_id IS NOT NULL ${opts.runId ? 'AND run_id = $1::uuid' : ''}
     ORDER BY received_at, ord`, opts.runId ? [opts.runId] : []);
  const out = { processed: 0, deferred: 0 };
  const blocked = new Set<string>();
  const runs = new Map<string, Run>();
  for (const m of rows) {
    if (blocked.has(m.guest_row_id!)) continue;
    try {
      let run = runs.get(m.run_id!);
      if (!run) { [run] = await db.query<Run>(`SELECT * FROM runs WHERE id=$1`, [m.run_id]); runs.set(m.run_id!, run); }
      const [guest] = await db.query<Guest>(`SELECT * FROM guests WHERE id=$1`, [m.guest_row_id]);
      if (!run || !guest) continue;

      if (run.status !== 'active' || new Date(m.received_at!).getTime() > new Date(run.closes_at).getTime()) {
        await db.query(`UPDATE messages SET status='ignored', error='received after the RSVP window closed' WHERE id=$1 AND status='queued'`, [m.id]);
        continue;
      }
      const earlier = (await db.query<{ body: string }>(
        `SELECT body FROM messages WHERE direction='in' AND status='processed' AND guest_row_id=$1 ORDER BY received_at, ord`, [guest.id])).map((r) => r.body ?? '');
      const near = new Date(run.closes_at).getTime() - now().getTime() < 2 * 60000;
      let outcome;
      try {
        outcome = await classifyReply(
          { eventName: run.event_name || run.event_id, guestName: guest.name || 'Guest', isClarificationReply: guest.state === 'awaiting_clarification', earlierReplies: earlier, reply: m.body ?? '' },
          { forceFallback: opts.forceFallback || near || m.attempts >= 3 });
      } catch (e) {
        if (!(e instanceof AiUnavailable)) throw e;
        await db.query(`UPDATE messages SET attempts = attempts + 1, error=$2 WHERE id=$1`, [m.id, String(e.message).slice(0, 300)]);
        blocked.add(guest.id);
        out.deferred++;
        continue;
      }
      const receivedAt = new Date(m.received_at!);
      const { patch, clarify } = applyClassification(guest, outcome.result, receivedAt);
      const done = await db.tx(async (q) => {
        // Claim the reply; a concurrent worker that got here first makes this a no-op (no double counting).
        const claimed = await q.query(
          `UPDATE messages SET status='processed', ai_input=$2::text::jsonb, ai_output=$3::text::jsonb, error=NULL WHERE id=$1 AND status='queued' RETURNING id`,
          [m.id, JSON.stringify({ source: outcome.source, input: outcome.input ?? null }), JSON.stringify({ result: outcome.result, raw: outcome.output ?? null })]);
        if (!claimed.length) return false;
        await updateGuest(q, guest.id, patch);
        if (clarify) {
          const c = mail.clarification(run!, guest, m.body ?? '');
          await queueEmails(q, [{ runId: run!.id, guestRowId: guest.id, kind: 'clarification', seq: 1, to: guest.email, subject: c.subject, body: c.body, replyToken: guest.token }]);
        }
        return true;
      });
      if (done) out.processed++;
    } catch (e) {
      console.error('processPending: reply failed', m.id, e);
      blocked.add(m.guest_row_id!);
    }
  }
  return out;
}
