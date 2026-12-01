// Timed ticks via Upstash QStash. Swap this file to change the scheduler.
import { Client } from '@upstash/qstash';
import { env } from './env';

interface Sched { id: string; t0: Date | string; closes_at: Date | string; reminder_gap_min: number }

const stamp = (d: Date) => d.toISOString().replace(/[-:T]/g, '').slice(0, 12); // YYYYMMDDHHmm (UTC)

/**
 * Publishes /api/tick calls: every minute from T0+1 to close+3 (minute-aligned, deduplicated by minute so overlapping runs
 * share ticks), plus the exact reminder and close times. Never throws; the cron backups and page-view ticks cover failures.
 */
export async function scheduleTicks(run: Sched, appBase?: string): Promise<{ published: number; skipped?: string }> {
  const e = env();
  const base = e.APP_BASE_URL ?? appBase;
  if (!e.QSTASH_TOKEN || !base) return { published: 0, skipped: 'QSTASH_TOKEN or APP_BASE_URL not set' };
  const url = `${base.replace(/\/$/, '')}/api/tick`;
  const t0 = new Date(run.t0).getTime();
  const close = new Date(run.closes_at).getTime();
  const msgs: { url: string; body: string; notBefore: number; deduplicationId: string; retries: number }[] = [];
  const add = (ms: number, id: string) => msgs.push({ url, body: '{}', notBefore: Math.ceil(ms / 1000), deduplicationId: id, retries: 1 });
  const seen = new Set<number>();
  for (let t = Math.ceil((t0 + 60000) / 60000) * 60000; t <= close + 3 * 60000; t += 60000) {
    if (seen.has(t)) continue;
    seen.add(t);
    add(t, `tick-${stamp(new Date(t))}`);
  }
  for (const k of [1, 2]) {
    const at = t0 + k * run.reminder_gap_min * 60000;
    if (at < close) add(at, `tick-r${k}-${run.id}`);
  }
  add(close, `tick-close-${run.id}`);
  try {
    const client = new Client({ token: e.QSTASH_TOKEN });
    for (let i = 0; i < msgs.length; i += 50) await client.batchJSON(msgs.slice(i, i + 50).map((m) => ({ url: m.url, body: JSON.parse(m.body), notBefore: m.notBefore, deduplicationId: m.deduplicationId, retries: m.retries })));
    return { published: msgs.length };
  } catch (err: any) {
    console.error('QStash scheduling failed', err);
    return { published: 0, skipped: String(err?.message ?? err) };
  }
}
