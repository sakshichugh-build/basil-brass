import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { setDb, pgliteDb, getDb } from '@/lib/db';
import { ingestInbound } from '@/lib/inbound';
import { now } from '@/lib/clock';

export async function freshDb() {
  const pg = new PGlite();
  await pg.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  setDb(pgliteDb(pg));
  return pg;
}

/** Build an in-memory .xlsx like the template. */
export function makeXlsx(guests: (string | number)[][], event: (string | number)[]): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['guest_id', 'name', 'email', 'vip'], ...guests]), 'Guests');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'], event]), 'Event');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

export const noHeaders = { get: () => undefined };
let n = 0;

/** Simulate a guest reply through the real inbound pipeline (same as IMAP). */
export async function replyFrom(runId: string, guestId: string, text: string, opts: { at?: Date; subject?: string; headers?: Record<string, string> } = {}) {
  const [g] = await getDb().query<{ token: string; email: string; event_id: string }>(
    `SELECT g.token, g.email, r.event_id FROM guests g JOIN runs r ON r.id=g.run_id WHERE g.run_id=$1 AND g.guest_id=$2`, [runId, guestId]);
  const h = opts.headers ?? {};
  return ingestInbound({
    messageId: `<test-${++n}@example.com>`,
    from: g.email,
    to: [`rsvp+${g.token}@gmail.com`],
    subject: opts.subject ?? `Re: [${g.event_id}] You're invited`,
    text,
    receivedAt: opts.at ?? now(),
    headers: { get: (k: string) => h[k.toLowerCase()] },
  });
}

export const sentTo = (runId: string) =>
  getDb().query<{ guest_id: string | null; to_email: string; kind: string; subject: string; body: string; status: string; ord: string }>(
    `SELECT g.guest_id, m.to_email, m.kind, m.subject, m.body, m.status, m.ord FROM messages m LEFT JOIN guests g ON g.id=m.guest_row_id
     WHERE m.run_id=$1 AND m.direction='out' ORDER BY m.ord`, [runId]);
