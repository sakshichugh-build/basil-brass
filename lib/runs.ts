import { randomBytes, randomUUID } from 'node:crypto';
import { addMin, now } from './clock';
import { getDb } from './db';
import * as mail from './emails';
import { queueEmails, drainOutbox, type QueueArgs } from './outbox';
import { formatError, type RosterEvent, type RosterGuest } from './roster';
import type { Guest, Run, RosterError } from './types';

const TOKEN_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newToken(): string {
  const b = randomBytes(8);
  return Array.from(b, (x) => TOKEN_CHARS[x % TOKEN_CHARS.length]).join('');
}

/** Save a validated roster as a new, isolated run and queue the invites + host "started" email (all in one transaction). */
export async function createRun(ev: RosterEvent, guests: RosterGuest[], warnings: string[]): Promise<{ run: Run; invitesQueued: number }> {
  const t0 = now();
  const runId = randomUUID();
  const closes = addMin(t0, ev.rsvp_window_minutes);
  return getDb().tx(async (q) => {
    const [run] = await q.query<Run>(
      `INSERT INTO runs (id, event_id, event_name, venue_capacity, host_email, reminder_gap_min, window_min, t0, closes_at, warnings, created_at)
       VALUES ($1::uuid,$2,$3,$4::int,$5,$6::int,$7::int,$8::timestamptz,$9::timestamptz,$10::text::jsonb,$8::timestamptz) RETURNING *`,
      [runId, ev.event_id, ev.event_name, ev.venue_capacity, ev.host_email, ev.reminder_gap_minutes, ev.rsvp_window_minutes,
        t0.toISOString(), closes.toISOString(), JSON.stringify(warnings)]);

    const rows: Guest[] = [];
    for (let i = 0; i < guests.length; i += 50) {
      const params: any[] = [];
      const vals = guests.slice(i, i + 50).map((g, j) => {
        const id = randomUUID();
        const b = params.length;
        params.push(id, runId, g.guest_id, g.name, g.email, g.vip, i + j + 1, newToken());
        return `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3},$${b + 4},$${b + 5},$${b + 6}::boolean,$${b + 7}::int,$${b + 8})`;
      });
      rows.push(...(await q.query<Guest>(
        `INSERT INTO guests (id, run_id, guest_id, name, email, vip, row_order, token) VALUES ${vals.join(',')} RETURNING *`, params)));
    }
    rows.sort((a, b) => a.row_order - b.row_order);

    const items: QueueArgs[] = rows.map((g) => {
      const m = mail.invite(run, g);
      return { runId, guestRowId: g.id, kind: 'invite', seq: 1, to: g.email, subject: m.subject, body: m.body, replyToken: g.token };
    });
    const s = mail.started(run, rows.length, warnings);
    items.push({ runId, kind: 'host_started', seq: 1, to: ev.host_email, subject: s.subject, body: s.body });
    const invitesQueued = await queueEmails(q, items);
    return { run, invitesQueued: invitesQueued - 1 };
  });
}

/** Log a rejected upload and (if there is a usable host email) email the host. Returns whether the host email went out. */
export async function rejectRoster(eventId: string | null, hostEmail: string | null, errors: RosterError[]): Promise<boolean> {
  const db = getDb();
  await db.query(`INSERT INTO rejections (event_id, host_email, errors) VALUES ($1,$2,$3::text::jsonb)`, [eventId, hostEmail, JSON.stringify(errors)]).catch((e) => console.error('rejection log failed', e));
  if (!hostEmail) return false;
  try {
    const m = mail.rejected(eventId, errors.map(formatError));
    const id = randomUUID();
    await queueEmails(db, [{ id, runId: null, kind: 'rejected', to: hostEmail, subject: m.subject, body: m.body }]);
    await drainOutbox({ max: 20 });
    const [row] = await db.query<{ status: string }>(`SELECT status FROM messages WHERE id=$1`, [id]);
    return row?.status === 'sent';
  } catch (e) {
    console.error('reject email failed', e);
    return false;
  }
}
