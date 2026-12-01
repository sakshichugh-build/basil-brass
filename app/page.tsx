'use client';
import { useState } from 'react';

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
    <main>
      <h1>Basil &amp; Brass RSVP</h1>
      <p className="muted">Upload one Excel roster per event. We email the guests, read their replies, and send you one final headcount with a dietary summary.</p>
      <form onSubmit={submit} className="card">
        <label htmlFor="file"><strong>Event roster (.xlsx)</strong></label>
        <div className="row" style={{ marginTop: 8 }}>
          <input id="file" type="file" name="file" accept=".xlsx,.xls" required />
          <button type="submit" disabled={busy}>{busy ? 'Checking and sending invites…' : 'Upload and start RSVP'}</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>Need the format? <a href="/BasilBrass_Input_Template.xlsx" download>Download the template</a> (sheets <code>Guests</code> and <code>Event</code>).</p>
      </form>

      {res?.ok && (
        <div className="card" role="status">
          <h2 className="ok" style={{ marginTop: 0 }}>RSVP started for {res.eventId}</h2>
          <p>{res.invitesQueued} of {res.guestCount} guests invited. Final headcount will be emailed at <strong>{ist(res.windowClosesAt!)}</strong>.</p>
          <p><a href={res.statusUrl}>Open the live status page</a></p>
          {!!res.warnings?.length && (<><strong className="warn">Warnings</strong><ul>{res.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></>)}
        </div>
      )}
      {res && !res.ok && (
        <div className="card" role="alert">
          <h2 className="err" style={{ marginTop: 0 }}>Roster rejected — no emails were sent to guests</h2>
          <ol>{res.errors?.map((e, i) => <li key={i}>{line(e)}</li>)}</ol>
          <p className="muted">{res.hostNotified ? 'We also emailed this list to the host address in the file. ' : 'We could not email the host (no usable host email). '}Please fix the file and upload it again.</p>
        </div>
      )}
    </main>
  );
}
