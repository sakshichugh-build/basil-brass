'use client';
import { useState } from 'react';
import Plate from './Plate';

interface Err { sheet: string | null; row: number | null; field: string | null; message: string; guest_id?: string }
interface Result { ok: boolean; runId?: string; eventId?: string | null; guestCount?: number; invitesQueued?: number; windowClosesAt?: string; statusUrl?: string; warnings?: string[]; errors?: Err[]; hostNotified?: boolean }

const line = (e: Err) => (e.sheet && e.row ? `${e.sheet} sheet, row ${e.row}${e.guest_id ? ` (${e.guest_id})` : ''}: ` : '') + e.message;
const ist = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) + ' IST';

export default function Home() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true); setRes(null);
    try {
      const r = await fetch('/api/upload', { method: 'POST', body: fd });
      setRes(await r.json());
    } catch {
      setRes({ ok: false, errors: [{ sheet: null, row: null, field: null, message: 'Could not reach the server. Please try again.' }] });
    } finally { setBusy(false); }
  }

  return (
    <>
      <header className="top">
        <span className="mark">Basil &amp; Brass</span>
        <a href="#upload">Upload a roster</a>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <h1><span className="ln"><span>Know who&rsquo;s coming</span></span><span className="ln"><span>before the first course</span></span></h1>
          <p className="lead">Upload one Excel roster per event. We email your guests, read their replies, and send you a single final headcount with every dietary need counted.</p>
          <a className="btn" href="#upload">Upload a roster</a>
        </div>
        <Plate />
      </section>

      <section id="upload" className="upload">
        <div className="upload-copy">
          <h2>Lay the table</h2>
          <p>One file per event, two sheets: <code>Guests</code> and <code>Event</code>. The window, the reminder gap and the venue capacity all live in the file.</p>
          <p><a href="/BasilBrass_Input_Template.xlsx" download>Download the template</a></p>
        </div>
        <div className="upload-card">
          <form onSubmit={submit} className="paper">
            <label htmlFor="file" className="paper-title">Event roster (.xlsx)</label>
            <input id="file" type="file" name="file" accept=".xlsx,.xls" required />
            <button type="submit" disabled={busy}>{busy ? 'Checking and sending invites…' : 'Upload and start RSVP'}</button>
          </form>

          {res?.ok && (
            <div className="paper note" role="status">
              <h3>RSVP started for {res.eventId}</h3>
              <p>{res.invitesQueued} of {res.guestCount} guests invited. Your final headcount will be emailed at <strong>{ist(res.windowClosesAt!)}</strong>.</p>
              <p><a href={res.statusUrl}>Open the live status page</a></p>
              {!!res.warnings?.length && (<><strong className="warn">Warnings</strong><ul>{res.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></>)}
            </div>
          )}
          {res && !res.ok && (
            <div className="paper note bad" role="alert">
              <h3>Roster rejected. No emails were sent to guests.</h3>
              <ol>{res.errors?.map((e, i) => <li key={i}>{line(e)}</li>)}</ol>
              <p>{res.hostNotified ? 'We also emailed this list to the host address in the file. ' : 'We could not email the host (no usable host email). '}Please fix the file and upload it again.</p>
            </div>
          )}
        </div>
      </section>

      <section className="steps" aria-label="How it works">
        <div className="step"><span className="verb">Upload</span><p>Drop in the roster. Anything wrong, a bad email or a missing column, is sent back to you in full and no guest hears a word.</p></div>
        <div className="step"><span className="verb">Invite</span><p>Every guest gets one invitation, then at most two reminders if they stay quiet, and never another email once they decline or say stop.</p></div>
        <div className="step"><span className="verb">Listen</span><p>Guests reply in their own words, in English or Hinglish. We read yes or no, the plus-ones and the dietary needs, and ask once when it is unclear.</p></div>
        <div className="step"><span className="verb">Count</span><p>When the window closes seats are given by rule, VIPs first, then the earliest yes. You receive one email with the headcount, and nothing goes to the caterer.</p></div>
      </section>

      <footer className="foot">
        <div className="foot-cols">
          <div><strong>Basil &amp; Brass Events</strong><span>RSVP headcount agent</span></div>
          <div><a href="/BasilBrass_Input_Template.xlsx" download>Roster template</a><a href="#upload">Upload a roster</a></div>
          <div><strong>Final headcount</strong><span>Sent to the host at window close</span></div>
        </div>
        <svg className="foot-mark" viewBox="0 0 1000 200" aria-hidden="true"><text x="0" y="158" fontSize="190" textLength="1000" lengthAdjust="spacingAndGlyphs">Basil &amp; Brass</text></svg>
      </footer>
    </>
  );
}
