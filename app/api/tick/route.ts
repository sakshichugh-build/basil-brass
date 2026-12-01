import { Receiver } from '@upstash/qstash';
import { env } from '@/lib/env';
import { runTick } from '@/lib/tick';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

async function authorised(req: Request, body: string): Promise<boolean> {
  const e = env();
  const url = new URL(req.url);
  if (e.CRON_SECRET) {
    if (req.headers.get('authorization') === `Bearer ${e.CRON_SECRET}`) return true; // Vercel cron
    if (url.searchParams.get('key') === e.CRON_SECRET) return true; // cron-job.org
  }
  const sig = req.headers.get('upstash-signature');
  if (sig && e.QSTASH_CURRENT_SIGNING_KEY && e.QSTASH_NEXT_SIGNING_KEY) {
    try {
      const r = new Receiver({ currentSigningKey: e.QSTASH_CURRENT_SIGNING_KEY, nextSigningKey: e.QSTASH_NEXT_SIGNING_KEY });
      return await r.verify({ signature: sig, body });
    } catch { return false; }
  }
  return false;
}

async function handle(req: Request) {
  try {
    const body = req.method === 'POST' ? await req.text() : '';
    if (!(await authorised(req, body))) return Response.json({ ok: false, error: 'unauthorised' }, { status: 401 });
    return Response.json({ ok: true, ...(await runTick()) });
  } catch (e: any) {
    console.error('tick failed', e);
    return Response.json({ ok: false, error: String(e?.message ?? e) }, { status: 200 }); // 200 so schedulers do not hammer retries
  }
}
export const GET = handle;
export const POST = handle;
