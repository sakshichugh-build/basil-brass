'use client';
import { useEffect, useState } from 'react';

export default function Countdown({ closesAt, closed }: { closesAt: string; closed: boolean }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(closesAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    // Refresh the server-rendered data every 20 s while open.
    const r = closed ? null : setInterval(() => location.reload(), 20000);
    return () => { clearInterval(t); if (r) clearInterval(r); };
  }, [closesAt, closed]);
  if (closed) return <span className="big ok">Closed</span>;
  if (left === null) return <span className="big">…</span>;
  const m = Math.floor(left / 60), s = left % 60;
  return <span className="big">{left === 0 ? 'Closing…' : `${m}:${String(s).padStart(2, '0')}`}</span>;
}
