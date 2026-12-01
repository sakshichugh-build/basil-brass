import { randomUUID } from 'node:crypto';
import { now } from './clock';
import { getDb, type Queryable } from './db';
import { env, mailDomain } from './env';
import { fromAddress, sendMail } from './mailer';
import type { Message } from './types';

export interface QueueArgs {
  id?: string; runId: string | null; guestRowId?: string | null; kind: string; seq?: number;
  to: string; subject: string; body: string; sendAfter?: Date; replyToken?: string | null;
}

export const placeholders = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `$${i + from}`).join(',');

function replyToFor(token?: string | null): string | null {
  const u = env().GMAIL_USER;
  if (!token || !u) return null;
  const [local, domain] = u.split('@');
  return `${local}+${token}@${domain}`;
}

const COLS = 'id, run_id, guest_row_id, direction, kind, seq, to_email, from_email, reply_to, subject, body, message_id, send_after';

/** Queue emails (never sends). Unique (run, guest, kind, seq) makes a repeated insert a no-op. Returns rows inserted. */
export async function queueEmails(q: Queryable, items: QueueArgs[]): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < items.length; i += 50) {
    const params: any[] = [];
    const rows = items.slice(i, i + 50).map((a) => {
      const b = params.length;
      params.push(
        a.id ?? randomUUID(), a.runId, a.guestRowId ?? null, a.kind, a.seq ?? 1, a.to, fromAddress(), replyToFor(a.replyToken),
        a.subject, a.body, `<${randomUUID()}@${mailDomain()}>`, (a.sendAfter ?? now()).toISOString(),
      );
      return `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::uuid,'out',$${b + 4},$${b + 5}::int,$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12}::timestamptz)`;
    });
    const res = await q.query(`INSERT INTO messages (${COLS}) VALUES ${rows.join(',')} ON CONFLICT DO NOTHING RETURNING id`, params);
    inserted += res.length;
  }
  return inserted;
}

async function suppression(m: Message): Promise<string | null> {
  if (!m.guest_row_id) return null;
  const [g] = await getDb().query<{ state: string; do_not_email: boolean; last_reply_at: Date | null; status: string }>(
    `SELECT g.state, g.do_not_email, g.last_reply_at, r.status FROM guests g JOIN runs r ON r.id = g.run_id WHERE g.id = $1`, [m.guest_row_id]);
  if (!g) return null;
  if (['invite', 'reminder', 'clarification', 'waitlist', 'confirmation'].includes(m.kind) && g.do_not_email) return 'guest opted out';
  if (m.kind === 'reminder' && (g.state !== 'pending' || g.last_reply_at || g.status === 'closed')) return 'guest already replied or run closed';
  if (m.kind === 'clarification' && (g.state === 'declined' || g.status === 'closed')) return 'guest declined or run closed';
  return null;
}

export interface DrainResult { sent: number; failed: number; ignored: number; deferred: number }

/**
 * Send queued emails (at most `max` per call, small delay between sends). Failures retry with backoff, 3 attempts max.
 * Provider limit / 4xx errors leave the email queued (attempt not consumed) and stop the batch. Never throws.
 */
export async function drainOutbox(opts: { max?: number; delayMs?: number } = {}): Promise<DrainResult> {
  const res: DrainResult = { sent: 0, failed: 0, ignored: 0, deferred: 0 };
  const db = getDb();
  const t = now();
  let batch: Message[];
  try {
    batch = await db.query<Message>(
      `UPDATE messages SET attempts = attempts + 1, send_after = $1::timestamptz + interval '2 minutes'
       WHERE id IN (SELECT id FROM messages WHERE direction='out' AND status='queued' AND send_after <= $1::timestamptz AND attempts < 3
                    ORDER BY ord LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING *`,
      [t.toISOString(), opts.max ?? 40]);
  } catch (e) {
    console.error('drainOutbox claim failed', e);
    return res;
  }
  batch.sort((a, b) => Number(a.ord) - Number(b.ord));
  for (const m of batch) {
    try {
      const why = await suppression(m);
      if (why) {
        await db.query(`UPDATE messages SET status='ignored', error=$2 WHERE id=$1`, [m.id, 'suppressed: ' + why]);
        res.ignored++;
        continue;
      }
      await sendMail({ to: m.to_email!, subject: m.subject!, text: m.body!, messageId: m.message_id!, replyTo: m.reply_to, kind: m.kind });
      await db.query(`UPDATE messages SET status='sent', sent_at=$2::timestamptz, error=NULL WHERE id=$1`, [m.id, now().toISOString()]);
      res.sent++;
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 500);
      const code = Number(e?.responseCode ?? 0);
      const temp = (code >= 400 && code < 500) || /rate|limit|quota|too many/i.test(msg);
      console.error('send failed', m.id, msg);
      if (temp) {
        // provider limit: keep queued, don't burn an attempt, retry in 10 minutes
        await db.query(`UPDATE messages SET attempts = attempts - 1, error=$2, send_after=$3::timestamptz WHERE id=$1`,
          [m.id, msg, new Date(now().getTime() + 10 * 60000).toISOString()]).catch(() => {});
        res.deferred++;
        break;
      }
      const dead = m.attempts >= 3; // attempts already counts this try
      await db.query(`UPDATE messages SET status=$2, error=$3, send_after=$4::timestamptz WHERE id=$1`,
        [m.id, dead ? 'failed' : 'queued', msg, new Date(now().getTime() + m.attempts * 60000).toISOString()]).catch(() => {});
      if (dead) res.failed++; else res.deferred++;
    }
  }
  return res;
}
