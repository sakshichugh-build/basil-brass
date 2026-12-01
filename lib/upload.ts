import { env } from './env';
import { initInboxState } from './imap';
import { drainOutbox } from './outbox';
import { createRun, rejectRoster } from './runs';
import { parseAndValidateRoster } from './roster';
import { scheduleTicks } from './schedule';

export interface UploadOutcome { status: number; body: Record<string, unknown> }

/** Whole upload flow. Never throws: any failure becomes a JSON error. */
export async function handleUpload(buf: Buffer | null, origin: string): Promise<UploadOutcome> {
  try {
    const r = parseAndValidateRoster(buf);
    if (r.errors.length || !r.event || !r.guests) {
      const hostNotified = await rejectRoster(r.eventId, r.hostEmail, r.errors);
      return { status: 400, body: { ok: false, eventId: r.eventId, errors: r.errors, hostNotified } };
    }
    // Only look at mail that arrives from now on, then create the run and send the invites.
    await initInboxState().catch((e) => console.error('initInboxState failed', e));
    const { run, invitesQueued } = await createRun(r.event, r.guests, r.warnings);
    const started = Date.now();
    for (let i = 0; i < 6 && Date.now() - started < 40000; i++) {
      const d = await drainOutbox({ max: 40, delayMs: env().MAIL_MODE === 'mock' ? 0 : 100 });
      if (d.sent + d.ignored === 0) break;
    }
    await scheduleTicks(run, origin);
    const base = (env().APP_BASE_URL ?? origin).replace(/\/$/, '');
    return {
      status: 200,
      body: {
        ok: true, runId: run.id, eventId: run.event_id, guestCount: r.guests.length, invitesQueued,
        windowClosesAt: new Date(run.closes_at).toISOString(), statusUrl: `${base}/runs/${run.id}`, warnings: r.warnings,
      },
    };
  } catch (e: any) {
    console.error('upload failed', e);
    return {
      status: 500,
      body: { ok: false, eventId: null, errors: [{ sheet: null, row: null, field: null, message: 'Server error while processing the upload: ' + String(e?.message ?? e).slice(0, 200) }], hostNotified: false },
    };
  }
}
