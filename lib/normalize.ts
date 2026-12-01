/**
 * Turn any spreadsheet cell (SheetJS cell object or raw value) into a trimmed string.
 * Handles hyperlinks / mailto:, rich text, formula results, numbers stored as text/number.
 */
export function normalizeCell(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell !== 'object' || cell instanceof Date) return clean(cell);
  const c = cell as { v?: unknown; w?: unknown; l?: { Target?: string }; r?: unknown; t?: string };
  let text = c.v !== undefined && c.v !== null ? clean(c.v) : '';
  if (!text && typeof c.w === 'string') text = clean(c.w);
  const link = c.l?.Target ? clean(c.l.Target) : '';
  if (/^mailto:/i.test(link)) {
    // A link cell whose text is not itself an address ("Email Neha"): the target is the address.
    if (!text.includes('@')) text = link;
  } else if (!text && link) text = link;
  return (/^mailto:/i.test(text) ? text.replace(/^mailto:/i, '').split('?')[0] : text).trim();
}

function clean(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  // Strip zero-width / nbsp junk that pasted Excel cells often carry.
  return String(v).replace(/[​-‍﻿]/g, '').replace(/ /g, ' ').trim();
}

/** Header names: case-insensitive, spaces/hyphens → underscore ("Guest ID" → "guest_id"). */
export const normalizeHeader = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');
