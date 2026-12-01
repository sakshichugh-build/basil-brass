'use client';
import { useState } from 'react';

export default function Admin({ runId, adminKey, guests }: { runId: string; adminKey: string; guests: string[] }) {
  const [guestId, setGuestId] = useState(guests[0] ?? '');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function call(action: string, body: object) {
    setBusy(true); setMsg('');
    try {
      const r = await fetch(`/api/admin/${action}?key=${encodeURIComponent(adminKey)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      setMsg(j.ok ? 'Done.' : `Error: ${j.error}`);
      if (j.ok) setTimeout(() => location.reload(), 600);
    } catch { setMsg('Request failed'); } finally { setBusy(false); }
  }

  return (
    <div className="panel">
      <strong>Demo controls</strong>
      <div className="row" style={{ marginTop: 8 }}>
        <select value={guestId} onChange={(e) => setGuestId(e.target.value)} aria-label="Guest">{guests.map((g) => <option key={g}>{g}</option>)}</select>
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply text, e.g. yes, bringing my wife (veg)" style={{ flex: 1, minWidth: 220 }} />
        <button disabled={busy || !text.trim()} onClick={() => call('simulate', { runId, guestId, text })}>Simulate reply</button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="alt" disabled={busy} onClick={() => call('tick', {})}>Run tick now</button>
        <button className="alt" disabled={busy} onClick={() => call('close', { runId })}>Close window now</button>
        <span className="muted">{msg}</span>
      </div>
    </div>
  );
}
