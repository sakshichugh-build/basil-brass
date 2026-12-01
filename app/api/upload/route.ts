import { handleUpload } from '@/lib/upload';
import { MAX_BYTES } from '@/lib/roster';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: CORS });
const bad = (message: string, field = 'file') =>
  reply(400, { ok: false, eventId: null, errors: [{ sheet: null, row: null, field, message }], hostNotified: false });

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });

export const GET = () =>
  reply(200, {
    ok: true,
    usage: 'POST an .xlsx roster as multipart/form-data (any file field) or as a raw request body.',
    maxBytes: MAX_BYTES,
    sheets: {
      Guests: { columns: ['guest_id', 'name', 'email', 'vip'], note: 'one row per guest; vip = Yes/No' },
      Event: { columns: ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'], note: 'exactly one data row' },
    },
    responses: {
      200: '{ok:true, runId, eventId, guestCount, invitesQueued, windowClosesAt, statusUrl, warnings[]}',
      400: '{ok:false, eventId, errors:[{sheet,row,field,message}], hostNotified}',
    },
    template: '/BasilBrass_Input_Template.xlsx',
  });

export async function POST(req: Request) {
  try {
    let buf: Buffer | null = null;
    const type = req.headers.get('content-type') ?? '';
    if (type.includes('multipart/form-data')) {
      let form: FormData;
      try { form = await req.formData(); } catch { return bad('Could not read the upload (malformed multipart body)'); }
      for (const [, v] of form.entries()) if (typeof v !== 'string') { buf = Buffer.from(await v.arrayBuffer()); break; }
      if (!buf) return bad('No file was uploaded (send the Excel file in a form field)');
    } else {
      buf = Buffer.from(await req.arrayBuffer());
      if (buf.length === 0) return bad('No file was uploaded (empty request body)');
    }
    const origin = new URL(req.url).origin;
    const out = await handleUpload(buf, origin);
    return reply(out.status, out.body);
  } catch (e: any) {
    console.error('POST /api/upload', e);
    return reply(400, { ok: false, eventId: null, errors: [{ sheet: null, row: null, field: 'file', message: 'Could not process the request: ' + String(e?.message ?? e).slice(0, 200) }], hostNotified: false });
  }
}
