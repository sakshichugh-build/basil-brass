import { now } from '@/lib/clock';
import { getDb } from '@/lib/db';
import { env } from '@/lib/env';
import { ingestInbound } from '@/lib/inbound';
import { drainOutbox } from '@/lib/outbox';
import { processPending } from '@/lib/process';
import { runTick } from '@/lib/tick';
import { randomUUID } from 'node:crypto';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Demo controls, only with ?key=ADMIN_KEY: simulate a reply (same pipeline as IMAP), run a tick, close the window now. */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params;
    const key = new URL(req.url).searchParams.get('key');
    const admin = env().ADMIN_KEY;
    if (!admin || key !== admin) return Response.json({ ok: false, error: 'unauthorised' }, { status: 401 });
    const body = await req.json().catch(() => ({} as any));
    const db = getDb();

    if (action === 'tick') return Response.json({ ok: true, ...(await runTick()) });

    if (action === 'close') {
      await db.query(`UPDATE runs SET closes_at = $2::timestamptz WHERE id=$1 AND status='active'`, [body.runId, now().toISOString()]);
      return Response.json({ ok: true, ...(await runTick()) });
    }

    if (action === 'simulate') {
      const [g] = await db.query<{ token: string; email: string; event_id: string }>(
        `SELECT g.token, g.email, r.event_id FROM guests g JOIN runs r ON r.id=g.run_id WHERE g.run_id=$1 AND g.guest_id=$2`, [body.runId, body.guestId]);
      if (!g || !String(body.text ?? '').trim()) return Response.json({ ok: false, error: 'unknown guest or empty text' }, { status: 400 });
      const gmail = (env().GMAIL_USER ?? 'rsvp@gmail.com').split('@');
      const r = await ingestInbound({
        messageId: `<sim-${randomUUID()}@simulated.local>`, from: g.email, to: [`${gmail[0]}+${g.token}@${gmail[1]}`],
        subject: `Re: [${g.event_id}] simulated reply`, text: String(body.text), receivedAt: now(), headers: { get: () => undefined },
      });
      const p = await processPending({ runId: body.runId });
      const d = await drainOutbox({ max: 40 });
      return Response.json({ ok: true, ingest: r, processed: p.processed, sent: d.sent });
    }
    return Response.json({ ok: false, error: 'unknown action' }, { status: 404 });
  } catch (e: any) {
    console.error('admin', e);
    return Response.json({ ok: false, error: String(e?.message ?? e) }, { status: 500 });
  }
}
