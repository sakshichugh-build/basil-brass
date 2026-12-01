import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!UUID.test(id)) return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    const db = getDb();
    const [run] = await db.query(`SELECT * FROM runs WHERE id=$1`, [id]);
    if (!run) return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    const guests = await db.query(
      `SELECT g.guest_id, g.name, g.vip, g.state, g.plus_ones, g.dietary, g.do_not_email, g.bounced, g.reminders_sent, g.clarification_sent,
              g.final_status, g.final_count, (SELECT count(*)::int FROM messages m WHERE m.guest_row_id=g.id AND m.direction='out' AND m.status='sent') AS emails_sent
       FROM guests g WHERE g.run_id=$1 ORDER BY g.row_order`, [id]);
    const counts: Record<string, number> = {};
    for (const g of guests) counts[g.final_status ?? g.state] = (counts[g.final_status ?? g.state] ?? 0) + 1;
    return Response.json({
      ok: true,
      run: {
        id: run.id, eventId: run.event_id, eventName: run.event_name, status: run.status, venueCapacity: run.venue_capacity,
        hostEmail: run.host_email, t0: run.t0, closesAt: run.closes_at, remindersSent: run.reminders_sent, warnings: run.warnings, closedAt: run.closed_at,
      },
      counts, guests, finalReport: run.final_report,
    });
  } catch (e: any) {
    console.error('GET /api/runs', e);
    return Response.json({ ok: false, error: 'could not load run' }, { status: 500 });
  }
}
