// Single source of "now" so tests can use a fake clock.
let fake: Date | null = null;
export const now = (): Date => (fake ? new Date(fake) : new Date());
export const setNow = (d: Date | null) => { fake = d; };
export const addMin = (d: Date, m: number) => new Date(d.getTime() + m * 60000);

/** "HH:MM" in Asia/Kolkata (24h). */
export const hhmmIST = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

/** "28 Nov 2026, 21:45 IST" */
export const fullIST = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) + ' IST';
