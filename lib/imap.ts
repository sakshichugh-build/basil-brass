import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { getDb } from './db';
import { env } from './env';
import { ingestInbound, type InboundEmail } from './inbound';

const MAILBOX = 'INBOX';
const BATCH = 100;

function client() {
  const e = env();
  return new ImapFlow({
    host: 'imap.gmail.com', port: 993, secure: true, logger: false,
    auth: { user: e.GMAIL_USER!, pass: e.GMAIL_APP_PASSWORD! },
    socketTimeout: 25000, greetingTimeout: 10000, connectionTimeout: 10000,
  });
}

const asList = (v: unknown): string[] => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map((x) => String(typeof x === 'object' && x && 'text' in x ? (x as any).text : x)));

function toInbound(p: ParsedMail, uid: number, uidvalidity: string, internalDate: Date): InboundEmail {
  const h = p.headers;
  const addrs = (a: ParsedMail['to']) => (a ? (Array.isArray(a) ? a : [a]).map((x) => x.text) : []);
  const text = p.text?.trim() ? p.text : typeof p.html === 'string' ? p.html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '') : '';
  return {
    messageId: p.messageId ?? null,
    inReplyTo: p.inReplyTo ?? null,
    references: p.references ? (Array.isArray(p.references) ? p.references : [p.references]) : [],
    from: p.from?.text ?? '',
    to: addrs(p.to),
    cc: addrs(p.cc),
    deliveredTo: [...asList(h.get('delivered-to')), ...asList(h.get('x-original-to'))],
    subject: p.subject ?? '',
    text,
    receivedAt: internalDate,
    headers: { get: (n: string) => { const v = h.get(n.toLowerCase()); return v === undefined ? undefined : asList(v).join(', '); } },
    uidKey: `${uidvalidity}-${uid}`,
  };
}

/**
 * Make sure we only look at mail that arrives from now on (called on upload, before invites go out).
 * Without this the first poll would replay the whole inbox.
 */
export async function initInboxState(): Promise<void> {
  if (env().MAIL_MODE === 'mock') return;
  const db = getDb();
  const [s] = await db.query(`SELECT 1 FROM inbox_state WHERE mailbox = $1`, [MAILBOX]);
  if (s) return;
  const c = client();
  await c.connect();
  try {
    const box = await c.mailboxOpen(MAILBOX, { readOnly: true });
    await db.query(
      `INSERT INTO inbox_state (mailbox, uidvalidity, last_uid) VALUES ($1,$2,$3::bigint) ON CONFLICT DO NOTHING`,
      [MAILBOX, String(box.uidValidity), Math.max(Number(box.uidNext) - 1, 0)]);
  } finally { await c.logout().catch(() => {}); }
}

/** Fetch new INBOX mail (UID > last_uid; UIDVALIDITY checked; dedupe on Message-ID) and feed it to the pipeline. */
export async function pollInbox(): Promise<{ fetched: number; error?: string }> {
  const e = env();
  if (e.MAIL_MODE === 'mock' || !e.GMAIL_USER || !e.GMAIL_APP_PASSWORD) return { fetched: 0 };
  const db = getDb();
  const c = client();
  c.on('error', (err) => console.error('imap error', err));
  try {
    await c.connect();
    const box = await c.mailboxOpen(MAILBOX, { readOnly: true });
    const validity = String(box.uidValidity);
    const [st] = await db.query<{ uidvalidity: string | null; last_uid: string }>(`SELECT * FROM inbox_state WHERE mailbox=$1`, [MAILBOX]);
    let last = st ? Number(st.last_uid) : Math.max(Number(box.uidNext) - 1, 0);
    // UIDVALIDITY changed: old UIDs are meaningless. Start over; Message-ID dedupe prevents double processing.
    if (st && st.uidvalidity && st.uidvalidity !== validity) last = 0;
    if (Number(box.uidNext) - 1 <= last) {
      await db.query(`INSERT INTO inbox_state (mailbox, uidvalidity, last_uid) VALUES ($1,$2,$3::bigint) ON CONFLICT (mailbox) DO UPDATE SET uidvalidity=$2, last_uid=$3::bigint`, [MAILBOX, validity, last]);
      return { fetched: 0 };
    }
    const msgs: { uid: number; source: Buffer; date: Date }[] = [];
    for await (const m of c.fetch(`${last + 1}:*`, { uid: true, source: true, internalDate: true }, { uid: true })) {
      if (m.uid > last && m.source) msgs.push({ uid: m.uid, source: m.source, date: new Date(m.internalDate as any) });
      if (msgs.length >= BATCH) break;
    }
    msgs.sort((a, b) => a.uid - b.uid);
    let done = last, fetched = 0;
    for (const m of msgs) {
      try {
        const parsed = await simpleParser(m.source);
        await ingestInbound(toInbound(parsed, m.uid, validity, isNaN(m.date.getTime()) ? new Date() : m.date));
        done = m.uid; fetched++;
      } catch (err) {
        console.error('ingest failed, will retry from uid', m.uid, err);
        break; // do not skip past a mail we could not store
      }
    }
    await db.query(`INSERT INTO inbox_state (mailbox, uidvalidity, last_uid) VALUES ($1,$2,$3::bigint) ON CONFLICT (mailbox) DO UPDATE SET uidvalidity=$2, last_uid=$3::bigint`, [MAILBOX, validity, done]);
    return { fetched };
  } catch (err: any) {
    console.error('pollInbox failed', err);
    return { fetched: 0, error: String(err?.message ?? err) };
  } finally {
    await c.logout().catch(() => {});
  }
}
