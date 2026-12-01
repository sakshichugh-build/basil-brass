import * as XLSX from 'xlsx';
import { normalizeCell, normalizeHeader } from './normalize';
import type { RosterError } from './types';

export const MAX_BYTES = 5 * 1024 * 1024;
const GUEST_HEADERS = ['guest_id', 'name', 'email', 'vip'];
const EVENT_HEADERS = ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'];
const EMAIL_RE = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]{2,}$/;

export const isEmail = (s: string) => EMAIL_RE.test(s);

export interface RosterGuest { guest_id: string; name: string; email: string; vip: boolean; row: number }
export interface RosterEvent {
  event_id: string; event_name: string; venue_capacity: number; host_email: string;
  reminder_gap_minutes: number; rsvp_window_minutes: number;
}
export interface RosterResult {
  errors: RosterError[];
  warnings: string[];
  /** event_id if one could be read (used in the rejection subject). */
  eventId: string | null;
  /** Host email only if it is valid, i.e. someone we can notify. */
  hostEmail: string | null;
  event?: RosterEvent;
  guests?: RosterGuest[];
}

export function formatError(e: RosterError): string {
  const where = e.sheet && e.row ? `${e.sheet} sheet, row ${e.row}${e.guest_id ? ` (${e.guest_id})` : ''}: ` : '';
  return where + e.message;
}

/** positive integer from "60", 60, "60.0"; null if invalid. */
export function parsePositiveInt(s: string): number | null {
  if (!/^\+?\d+(\.0+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parseVip(s: string): boolean | null {
  const v = s.trim().toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(v)) return true;
  if (['', 'no', 'n', 'false', '0'].includes(v)) return false;
  return null;
}

interface Table { headers: string[]; rows: { row: number; v: Record<string, string> }[] }

function readTable(ws: XLSX.WorkSheet, required: string[]): Table | null {
  const ref = ws['!ref'];
  if (!ref) return { headers: [], rows: [] };
  const range = XLSX.utils.decode_range(ref);
  const grid: { row: number; cells: string[] }[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) cells.push(normalizeCell(ws[XLSX.utils.encode_cell({ r, c })]));
    grid.push({ row: r + 1, cells });
  }
  const hi = grid.findIndex((g) => g.cells.some(Boolean));
  if (hi < 0) return { headers: [], rows: [] };
  const headers = grid[hi].cells.map(normalizeHeader);
  const rows = grid.slice(hi + 1).map((g) => {
    const v: Record<string, string> = {};
    headers.forEach((h, i) => { if (h && !(h in v)) v[h] = g.cells[i] ?? ''; });
    return { row: g.row, v };
  });
  // "Fully blank" is judged on the known columns only, so stray notes in extra columns are ignored.
  return { headers, rows: rows.filter((r) => required.some((k) => r.v[k])) };
}

const err = (sheet: string | null, row: number | null, field: string | null, message: string, guest_id?: string): RosterError =>
  ({ sheet, row, field, message, ...(guest_id ? { guest_id } : {}) });

export function parseAndValidateRoster(input: Buffer | Uint8Array | null | undefined): RosterResult {
  const out: RosterResult = { errors: [], warnings: [], eventId: null, hostEmail: null };
  const fileErr = (m: string) => { out.errors.push(err(null, null, 'file', m)); return out; };

  if (!input || input.length === 0) return fileErr('No file was uploaded (the file is empty)');
  if (input.length > MAX_BYTES) return fileErr('File is too large (maximum 5 MB)');
  const buf = Buffer.from(input);
  const zip = buf[0] === 0x50 && buf[1] === 0x4b;
  const ole = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
  if (!zip && !ole) return fileErr('Not a readable Excel file (.xlsx or .xls expected)');

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: 'buffer', cellFormula: false });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return fileErr(/password|encrypt/i.test(m) ? 'The Excel file is password-protected' : 'Not a readable Excel file (it may be corrupt)');
  }

  const sheet = (name: string) => {
    const n = wb.SheetNames.find((s) => s.trim().toLowerCase() === name);
    return n ? wb.Sheets[n] : undefined;
  };
  const gws = sheet('guests');
  const ews = sheet('event');

  // ---- Event sheet -------------------------------------------------------
  let event: Partial<RosterEvent> = {};
  if (!ews) out.errors.push(err('Event', null, 'sheet', 'Event sheet is missing'));
  else {
    const t = readTable(ews, EVENT_HEADERS)!;
    const missing = EVENT_HEADERS.filter((h) => !t.headers.includes(h));
    if (missing.length) out.errors.push(err('Event', null, 'header', `Event sheet is missing required column(s): ${missing.join(', ')}`));
    if (t.rows.length === 0) out.errors.push(err('Event', null, 'row', 'Event sheet has no data row'));
    else if (t.rows.length > 1) out.errors.push(err('Event', t.rows[1].row, 'row', `only one data row is allowed (found ${t.rows.length}); extra row`));
    const r = t.rows[0];
    if (r) {
      const row = r.row;
      const v = r.v;
      const event_id = v.event_id ?? '';
      if (event_id) out.eventId = event_id;
      else if (!missing.includes('event_id')) out.errors.push(err('Event', row, 'event_id', 'event_id is missing'));
      const host = (v.host_email ?? '').toLowerCase();
      if (!host) { if (!missing.includes('host_email')) out.errors.push(err('Event', row, 'host_email', 'host_email is missing')); }
      else if (!isEmail(host)) out.errors.push(err('Event', row, 'host_email', `host_email "${v.host_email}" is not a valid email address`));
      else out.hostEmail = host;
      const nums: Record<string, number | null> = {};
      for (const f of ['venue_capacity', 'reminder_gap_minutes', 'rsvp_window_minutes']) {
        if (missing.includes(f)) continue;
        const raw = v[f] ?? '';
        if (!raw) { out.errors.push(err('Event', row, f, `${f} is missing`)); nums[f] = null; continue; }
        const n = parsePositiveInt(raw);
        if (n === null) out.errors.push(err('Event', row, f, `${f} must be a positive whole number (got "${raw}")`));
        nums[f] = n;
      }
      event = {
        event_id, event_name: v.event_name ?? '', host_email: host,
        venue_capacity: nums.venue_capacity ?? undefined,
        reminder_gap_minutes: nums.reminder_gap_minutes ?? undefined,
        rsvp_window_minutes: nums.rsvp_window_minutes ?? undefined,
      };
      if (!v.event_name && !missing.includes('event_name')) out.warnings.push('Event name is missing (the event_id will be used in emails)');
      const gap = event.reminder_gap_minutes, win = event.rsvp_window_minutes;
      if (gap && win && gap >= win) out.warnings.push(`reminder_gap_minutes (${gap}) is not less than rsvp_window_minutes (${win}), so no reminders will fit`);
      if (win && win > 120) out.warnings.push(`rsvp_window_minutes is ${win}, more than 120 (the owner expects results within 2 hours)`);
    }
  }

  // ---- Guests sheet ------------------------------------------------------
  const guests: RosterGuest[] = [];
  if (!gws) out.errors.push(err('Guests', null, 'sheet', 'Guests sheet is missing'));
  else {
    const t = readTable(gws, GUEST_HEADERS)!;
    const missing = GUEST_HEADERS.filter((h) => !t.headers.includes(h));
    if (missing.length) out.errors.push(err('Guests', null, 'header', `Guests sheet is missing required column(s): ${missing.join(', ')}`));
    else if (t.rows.length === 0) out.errors.push(err('Guests', null, 'rows', 'Guests sheet has no guests (no data rows)'));
    else {
      const seenId = new Map<string, number>();
      const byEmail = new Map<string, RosterGuest[]>();
      for (const { row, v } of t.rows) {
        const gid = v.guest_id;
        const email = (v.email ?? '').toLowerCase();
        if (!gid) out.errors.push(err('Guests', row, 'guest_id', 'guest_id is missing'));
        else if (seenId.has(gid)) out.errors.push(err('Guests', row, 'guest_id', `guest_id "${gid}" is duplicated (first used in row ${seenId.get(gid)})`, gid));
        else seenId.set(gid, row);
        if (!email) out.errors.push(err('Guests', row, 'email', 'email is missing', gid));
        else if (!isEmail(email)) out.errors.push(err('Guests', row, 'email', `email "${v.email}" is not a valid email address`, gid));
        const vip = parseVip(v.vip ?? '');
        if (vip === null) out.errors.push(err('Guests', row, 'vip', `vip value "${v.vip}" is not valid (use Yes/No)`, gid));
        if (!v.name) out.warnings.push(`Guests sheet, row ${row}${gid ? ` (${gid})` : ''}: name is missing ("Guest" will be used in emails)`);
        const g = { guest_id: gid ?? '', name: v.name ?? '', email, vip: vip ?? false, row };
        guests.push(g);
        if (email && isEmail(email)) byEmail.set(email, [...(byEmail.get(email) ?? []), g]);
      }
      for (const [e, gs] of byEmail)
        if (gs.length > 1) out.warnings.push(`Duplicate guest email ${e} on rows ${gs.map((g) => g.row).join(', ')} (${gs.map((g) => g.guest_id).join(', ')})`);
    }
  }

  if (out.errors.length === 0) {
    out.event = event as RosterEvent;
    out.guests = guests;
  }
  return out;
}
