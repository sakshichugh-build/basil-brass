import { createHash } from 'node:crypto';
import { getDb } from './db';
import { env } from './env';
import { failedRecipients, emailOf, isAutoReply, isBounce, stripQuoted, tokensIn, type InboundHeaders } from './replies';
import { placeholders } from './outbox';
import type { Guest, Run } from './types';

export interface InboundEmail {
  messageId: string | null;
  inReplyTo?: string | null;
  references?: string[];
  from: string;
  to: string[];
  cc?: string[];
  deliveredTo?: string[];
  subject: string;
  text: string;
  receivedAt: Date;
  headers: InboundHeaders;
  /** Used to make a stable synthetic Message-ID when the mail has none. */
  uidKey?: string;
}

export interface IngestResult { status: 'queued' | 'ignored'; reason?: string; runId?: string | null; guestRowId?: string | null }

type Matched = Guest & { run_status: string; run_closes_at: Date; host_email: string; event_id: string };

const SELECT_G = `SELECT g.*, r.status AS run_status, r.closes_at AS run_closes_at, r.host_email, r.event_id FROM guests g JOIN runs r ON r.id = g.run_id`;

/** Match an inbound email to a guest: plus-token → In-Reply-To/References → sender + [event_id] in subject (active runs only). */
export async function matchGuest(e: InboundEmail): Promise<Matched | null> {
  const db = getDb();
  const addrs = [...e.to, ...(e.cc ?? []), ...(e.deliveredTo ?? [])];
  const tokens = [...new Set(tokensIn(addrs))];
  if (tokens.length) {
    const [g] = await db.query<Matched>(`${SELECT_G} WHERE g.token IN (${placeholders(tokens.length)}) LIMIT 1`, tokens);
    if (g) return g;
  }
  const ids = [...new Set([e.inReplyTo, ...(e.references ?? [])].filter((x): x is string => !!x))];
  if (ids.length) {
    const [g] = await db.query<Matched>(
      `${SELECT_G} WHERE g.id = (SELECT guest_row_id FROM messages WHERE direction='out' AND guest_row_id IS NOT NULL AND message_id IN (${placeholders(ids.length)}) LIMIT 1)`, ids);
    if (g) return g;
  }
  const eid = e.subject.match(/\[([^\]]+)\]/)?.[1]?.trim();
  if (eid) {
    const [g] = await db.query<Matched>(
      `${SELECT_G} WHERE lower(g.email) = $1 AND r.event_id = $2 AND r.status = 'active' ORDER BY r.created_at DESC, g.row_order LIMIT 1`,
      [emailOf(e.from), eid]);
    if (g) return g;
  }
  return null;
}

async function logRow(e: InboundEmail, mid: string, status: 'ignored' | 'queued', reason: string | null, g: Matched | null, body: string, from: string) {
  const rows = await getDb().query<{ id: string }>(
    `INSERT INTO messages (run_id, guest_row_id, direction, kind, to_email, from_email, subject, body, message_id, in_reply_to, status, error, received_at)
     VALUES ($1::uuid,$2::uuid,'in','reply',$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz) ON CONFLICT DO NOTHING RETURNING id`,
    [g?.run_id ?? null, g?.id ?? null, e.to[0] ?? null, from, e.subject.slice(0, 300), body.slice(0, 5000), mid, e.inReplyTo ?? null, status, reason, e.receivedAt.toISOString()]);
  return rows.length > 0;
}

/**
 * Single entry point for every inbound email (IMAP and the admin "simulate a reply" box).
 * Dedupes on Message-ID, matches, applies the ignore rules, strips quoted text, and stores a `queued` reply for processing.
 */
export async function ingestInbound(e: InboundEmail): Promise<IngestResult> {
  const db = getDb();
  const mid = e.messageId?.trim() || `<synthetic-${createHash('sha1').update([e.uidKey, e.from, e.subject, e.receivedAt.toISOString(), e.text].join('|')).digest('hex').slice(0, 24)}@inbound.local>`;
  const [dup] = await db.query(`SELECT 1 FROM messages WHERE message_id = $1`, [mid]);
  if (dup) return { status: 'ignored', reason: 'duplicate' };

  const from = emailOf(e.from);
  const own = (env().GMAIL_USER ?? '').toLowerCase();
  if (own && from === own) { await logRow(e, mid, 'ignored', 'from our own address', null, e.text, from); return { status: 'ignored', reason: 'own address' }; }

  if (isBounce(e.from, e.subject, e.headers)) {
    let guestId: string | null = null;
    const m = await matchGuest({ ...e, to: [] }); // In-Reply-To / References only
    if (m) guestId = m.id;
    else {
      const bad = failedRecipients(e.text + ' ' + (e.headers.get('x-failed-recipients') ?? ''), own ? [own] : []);
      for (const b of bad) {
        const [g] = await db.query<{ id: string }>(
          `SELECT g.id FROM guests g JOIN runs r ON r.id = g.run_id WHERE lower(g.email) = $1 AND r.status = 'active' ORDER BY r.created_at DESC LIMIT 1`, [b]);
        if (g) { guestId = g.id; break; }
      }
    }
    if (guestId) await db.query(`UPDATE guests SET bounced = true WHERE id = $1`, [guestId]);
    await logRow(e, mid, 'ignored', guestId ? 'bounce: guest marked bounced' : 'bounce: no guest matched', m, e.text, from);
    return { status: 'ignored', reason: 'bounce' };
  }

  const g = await matchGuest(e);
  if (!g) { await logRow(e, mid, 'ignored', 'no matching guest', null, e.text, from); return { status: 'ignored', reason: 'no match' }; }

  const fail = async (reason: string): Promise<IngestResult> => {
    await logRow(e, mid, 'ignored', reason, g, e.text, from);
    return { status: 'ignored', reason, runId: g.run_id, guestRowId: g.id };
  };
  if (g.host_email.toLowerCase() === from && g.email.toLowerCase() !== from) return fail('from the host');
  if (isAutoReply(e.headers, e.subject, from)) return fail('auto-reply');
  if (g.run_status !== 'active' || e.receivedAt.getTime() > new Date(g.run_closes_at).getTime()) return fail('received after the RSVP window closed');

  const body = stripQuoted(e.text);
  const inserted = await logRow(e, mid, 'queued', null, g, body, from);
  return inserted ? { status: 'queued', runId: g.run_id, guestRowId: g.id } : { status: 'ignored', reason: 'duplicate' };
}

export type { Run };
