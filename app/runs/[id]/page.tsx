import { after } from 'next/server';
import { notFound } from 'next/navigation';
import { getDb } from '@/lib/db';
import { env } from '@/lib/env';
import { maybeTick } from '@/lib/tick';
import Countdown from './Countdown';
import Admin from './Admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tone = (s: string) => ({ ATTENDING: 'good', WAITLISTED: 'warm', attending: 'good', declined: 'dim', DECLINED: 'dim', NO_REPLY: 'dim', unresolved: 'dim' } as Record<string, string>)[s] ?? '';
const ist = (d: Date | string | null) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(d)) + ' IST' : '');

export default async function RunPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ admin?: string }> }) {
  const { id } = await props.params;
  const { admin } = await props.searchParams;
  if (!UUID.test(id)) notFound();
  const db = getDb();
  const [run] = await db.query(`SELECT * FROM runs WHERE id=$1`, [id]);
  if (!run) notFound();
  after(() => maybeTick().catch((e) => console.error('page tick failed', e))); // self-heal if the scheduler missed
  const guests = await db.query(
    `SELECT g.*, (SELECT count(*)::int FROM messages m WHERE m.guest_row_id=g.id AND m.direction='out' AND m.status='sent') AS emails_sent
     FROM guests g WHERE g.run_id=$1 ORDER BY g.row_order`, [id]);
  const log = await db.query(
    `SELECT m.direction, m.kind, m.to_email, m.from_email, m.subject, m.body, m.status, m.error, m.created_at, m.sent_at, m.received_at, g.guest_id
     FROM messages m LEFT JOIN guests g ON g.id = m.guest_row_id WHERE m.run_id=$1 ORDER BY m.ord`, [id]);
  const isAdmin = !!env().ADMIN_KEY && admin === env().ADMIN_KEY;
  const closed = run.status === 'closed';
  const attending = guests.reduce((s: number, g: any) => s + (g.final_status === 'ATTENDING' ? g.final_count : 0), 0);

  return (
    <>
      <header className="top"><a className="mark" href="/">Basil &amp; Brass</a><span className="muted">{closed ? 'Window closed' : 'Window open'}</span></header>
      <main className="run">
        <h1>{run.event_name || run.event_id} <span className="muted">{run.event_id}</span></h1>
        <p className="meta">Capacity {run.venue_capacity} · window {run.window_min} min · reminders every {run.reminder_gap_min} min · closes {ist(run.closes_at)}</p>

        <div className="stats">
          <div className="stat"><div className="muted">{closed ? 'RSVP window' : 'Time left'}</div><Countdown closesAt={new Date(run.closes_at).toISOString()} closed={closed} /></div>
          {closed && <div className="stat"><div className="muted">Total headcount</div><span className="big">{attending}</span></div>}
          <div className="stat"><div className="muted">Guests</div><span className="big">{guests.length}</span></div>
        </div>

        {isAdmin && <Admin runId={id} adminKey={admin!} guests={guests.map((g: any) => g.guest_id)} />}
        {!!run.warnings?.length && <div className="panel"><strong className="warn">Warnings</strong><ul>{run.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul></div>}

        {closed && run.final_report && (<><h2>Final report</h2><pre className="paper-pre">{run.final_report}</pre></>)}

        <h2>Guests</h2>
        <div className="panel flush">
          <table>
            <thead><tr><th>ID</th><th>Name</th><th>VIP</th><th>Status</th><th className="num">Plus-ones</th><th>Dietary</th><th className="num">Emails sent</th></tr></thead>
            <tbody>
              {guests.map((g: any) => (
                <tr key={g.id}>
                  <td>{g.guest_id}</td><td>{g.name}</td><td>{g.vip ? '★' : ''}</td>
                  <td className={'st ' + tone(g.final_status ?? g.state)}>{g.final_status ?? g.state}{g.do_not_email ? ' (opted out)' : ''}{g.bounced ? ' (bounced)' : ''}</td>
                  <td className="num">{g.plus_ones}</td>
                  <td>{(g.dietary ?? []).map((d: any) => `${d.requirement} ${d.count}`).join(', ')}</td>
                  <td className="num">{g.emails_sent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2>Email log</h2>
        <div className="panel flush">
          <table>
            <thead><tr><th>Time</th><th>Dir</th><th>Guest</th><th>Kind</th><th>Subject</th><th>Status</th></tr></thead>
            <tbody>
              {log.map((m: any, i: number) => (
                <tr key={i}>
                  <td>{ist(m.sent_at ?? m.received_at ?? m.created_at)}</td><td>{m.direction === 'out' ? 'out →' : '← in'}</td><td>{m.guest_id ?? ''}</td><td>{m.kind}</td>
                  <td className="wrap"><details><summary>{m.subject}</summary><pre>{m.body}</pre></details></td>
                  <td className={m.status === 'failed' ? 'err' : ''}>{m.status}{m.error ? ` (${m.error})` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </>
  );
}
