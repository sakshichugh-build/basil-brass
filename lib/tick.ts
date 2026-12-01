import { now } from './clock';
import { getDb } from './db';
import * as mail from './emails';
import { allocate } from './allocate';
import { pollInbox } from './imap';
import { drainOutbox, queueEmails, type QueueArgs } from './outbox';
import { processPending } from './process';
import { buildFinalReport, escalatedVips } from './report';
import { dueReminderSlot } from './rules';
import { env } from './env';
import type { Guest, Run } from './types';

/** Queue the due reminder (slot 1 at t0+gap, slot 2 at t0+2*gap, only before close) for guests who have not replied at all. */
export async function queueReminders(run: Run, at = now()): Promise<number> {
  const slot = dueReminderSlot({ ...run, t0: new Date(run.t0), closes_at: new Date(run.closes_at) }, at);
  if (!slot) return 0;
  return getDb().tx(async (q) => {
    // Advancing the run counter first makes concurrent ticks idempotent.
    const adv = await q.query(`UPDATE runs SET reminders_sent=$2::int WHERE id=$1 AND reminders_sent=$2::int-1 AND status='active' RETURNING id`, [run.id, slot]);
    if (!adv.length) return 0;
    const guests = await q.query<Guest>(
      `SELECT g.* FROM guests g WHERE g.run_id=$1 AND g.state='pending' AND g.last_reply_at IS NULL AND NOT g.do_not_email AND NOT g.bounced
         AND g.reminders_sent = $2::int-1
         AND EXISTS (SELECT 1 FROM messages m WHERE m.guest_row_id=g.id AND m.kind='invite' AND m.status='sent')
       ORDER BY g.row_order`, [run.id, slot]);
    if (!guests.length) return 0;
    await q.query(`UPDATE guests SET reminders_sent=$2::int WHERE id IN (${guests.map((_, i) => `$${i + 3}::uuid`).join(',')}) AND run_id=$1`, [run.id, slot, ...guests.map((g) => g.id)]);
    const items: QueueArgs[] = guests.map((g) => {
      const m = mail.reminder(run, g, slot);
      return { runId: run.id, guestRowId: g.id, kind: 'reminder', seq: slot, to: g.email, subject: m.subject, body: m.body, replyToken: g.token };
    });
    return queueEmails(q, items);
  });
}

/**
 * Close a run: allocate seats, tally, queue waitlist/confirmation notices, VIP escalations and the final email, mark closed.
 * One transaction, guarded by status='active', so running it twice is harmless. Returns the final report (or null if already closed).
 */
export async function closeRun(runId: string, at = now()): Promise<string | null> {
  return getDb().tx(async (q) => {
    const [run] = await q.query<Run>(`UPDATE runs SET status='closed', closed_at=$2::timestamptz WHERE id=$1 AND status='active' RETURNING *`, [runId, at.toISOString()]);
    if (!run) return null;
    const guests = await q.query<Guest>(`SELECT * FROM guests WHERE run_id=$1 ORDER BY row_order`, [runId]);
    const alloc = allocate(run.venue_capacity, guests.map((g) => ({ ...g, yes_at: g.yes_at ? new Date(g.yes_at) : null })));
    const fin = guests.map((g, i) => ({ ...g, final_status: alloc[i].status, final_count: alloc[i].count }));
    for (const g of fin)
      await q.query(`UPDATE guests SET final_status=$2, final_count=$3::int WHERE id=$1`, [g.id, g.final_status, g.final_count]);
    const report = buildFinalReport(run, fin);
    await q.query(`UPDATE runs SET final_report=$2 WHERE id=$1`, [runId, report]);

    const items: QueueArgs[] = [];
    const vips = new Set(escalatedVips(fin));
    for (const g of fin.filter((g) => vips.has(g.guest_id))) {
      const m = mail.escalation(run, g);
      items.push({ runId, guestRowId: g.id, kind: 'escalation', seq: 1, to: run.host_email, subject: m.subject, body: m.body });
    }
    await queueEmails(q, items); // escalations first, so they are sent before the final email
    const f = mail.finalHeadcount(run, report);
    await queueEmails(q, [{ runId, kind: 'final', seq: 1, to: run.host_email, subject: f.subject, body: f.body }]);
    const notices: QueueArgs[] = [];
    for (const g of fin) {
      if (g.do_not_email) continue;
      if (g.final_status === 'WAITLISTED') {
        const m = mail.waitlist(run, g);
        notices.push({ runId, guestRowId: g.id, kind: 'waitlist', seq: 1, to: g.email, subject: m.subject, body: m.body, replyToken: g.token });
      } else if (g.final_status === 'ATTENDING' && env().SEND_CONFIRMATIONS) {
        const m = mail.confirmation(run, g, g.final_count!);
        notices.push({ runId, guestRowId: g.id, kind: 'confirmation', seq: 1, to: g.email, subject: m.subject, body: m.body, replyToken: g.token });
      }
    }
    await queueEmails(q, notices);
    return report;
  });
}

export interface TickResult { ran: boolean; reason?: string; remindersQueued: number; closed: string[]; processed: number; sent: number; errors: string[] }

/**
 * Everything time-based. Idempotent: safe to call many times, concurrently. Each step has its own try/catch so one
 * bad run or email never stops the rest.
 */
export async function runTick(): Promise<TickResult> {
  const db = getDb();
  const res: TickResult = { ran: false, remindersQueued: 0, closed: [], processed: 0, sent: 0, errors: [] };
  const t = now();
  const lock = await db.query(`UPDATE locks SET until = $1::timestamptz + interval '55 seconds' WHERE name='tick' AND until < $1::timestamptz RETURNING name`, [t.toISOString()]);
  if (!lock.length) return { ...res, reason: 'another tick is running' };
  res.ran = true;
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try { return await fn(); } catch (e: any) { console.error(`tick step failed: ${name}`, e); res.errors.push(`${name}: ${String(e?.message ?? e).slice(0, 200)}`); }
  };
  try {
    const active = (await step('load runs', () => db.query<Run>(`SELECT * FROM runs WHERE status='active' ORDER BY created_at`))) ?? [];
    if (active.length) {
      await step('poll inbox', () => pollInbox());
      const p = await step('process replies', () => processPending());
      res.processed += p?.processed ?? 0;
    }
    for (const run of active) {
      if (new Date(run.closes_at) > now()) {
        const n = await step(`reminders ${run.id}`, () => queueReminders(run));
        res.remindersQueued += n ?? 0;
      }
    }
    for (const run of active.filter((r) => new Date(r.closes_at) <= now())) {
      await step(`close ${run.id}`, async () => {
        await step('final poll', () => pollInbox());
        const p = await processPending({ runId: run.id, forceFallback: true });
        res.processed += p.processed;
        if (await closeRun(run.id)) res.closed.push(run.id);
      });
    }
    const d = await step('drain outbox', () => drainOutbox({ max: 40, delayMs: env().MAIL_MODE === 'mock' ? 0 : 100 }));
    res.sent += d?.sent ?? 0;
  } finally {
    await db.query(`UPDATE locks SET until='epoch' WHERE name='tick'`).catch(() => {});
  }
  return res;
}

/** Throttled tick for page views (at most once per 30 s, shared across instances through the DB). */
export async function maybeTick(): Promise<void> {
  const t = now().toISOString();
  const got = await getDb().query(`UPDATE locks SET until = $1::timestamptz + interval '30 seconds' WHERE name='status-tick' AND until < $1::timestamptz RETURNING name`, [t]);
  if (got.length) await runTick();
}
