import { describe, it, expect } from 'vitest';
import { normalizeCell, normalizeHeader } from '@/lib/normalize';
import { parsePositiveInt, parseVip } from '@/lib/roster';

describe('normalizeCell', () => {
  it('handles blanks and primitives', () => {
    expect(normalizeCell(undefined)).toBe('');
    expect(normalizeCell(null)).toBe('');
    expect(normalizeCell('  hi  ')).toBe('hi');
    expect(normalizeCell(60)).toBe('60');
    expect(normalizeCell({ t: 'n', v: 60 })).toBe('60');
    expect(normalizeCell({ t: 'b', v: true })).toBe('TRUE');
  });
  it('strips zero-width and nbsp', () => {
    expect(normalizeCell({ t: 's', v: '​foo ' })).toBe('foo');
  });
  it('handles mailto hyperlinks', () => {
    expect(normalizeCell({ t: 's', v: 'a@x.com', l: { Target: 'mailto:a@x.com' } })).toBe('a@x.com');
    expect(normalizeCell({ t: 's', v: 'Email Amit', l: { Target: 'mailto:amit@x.com?subject=hi' } })).toBe('amit@x.com');
    expect(normalizeCell({ t: 's', v: 'mailto:b@x.com' })).toBe('b@x.com');
  });
  it('falls back to formatted text', () => {
    expect(normalizeCell({ t: 's', w: ' 15 ' })).toBe('15');
  });
  it('keeps ? in ordinary text', () => {
    expect(normalizeCell('Who?')).toBe('Who?');
  });
});

describe('helpers', () => {
  it('normalizeHeader', () => {
    expect(normalizeHeader(' Guest ID ')).toBe('guest_id');
    expect(normalizeHeader('RSVP_Window_Minutes')).toBe('rsvp_window_minutes');
  });
  it('parsePositiveInt', () => {
    for (const ok of ['60', '60.0', ' 60'.trim(), '+5']) expect(parsePositiveInt(ok)).not.toBeNull();
    for (const bad of ['0', '-5', '6.5', 'sixty', '', '1e3']) expect(parsePositiveInt(bad)).toBeNull();
  });
  it('parseVip', () => {
    for (const t of ['Yes', 'y', 'TRUE', '1']) expect(parseVip(t)).toBe(true);
    for (const f of ['No', 'N', 'false', '0', '']) expect(parseVip(f)).toBe(false);
    expect(parseVip('maybe')).toBeNull();
  });
});
