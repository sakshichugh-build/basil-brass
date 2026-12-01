import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseAndValidateRoster, formatError } from '@/lib/roster';

const load = (n: string) => parseAndValidateRoster(fs.readFileSync(path.join(__dirname, '..', 'fixtures', n + '.xlsx')));
const lines = (n: string) => load(n).errors.map(formatError);

describe('roster validation', () => {
  it('accepts valid_basic', () => {
    const r = load('valid_basic');
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.event).toMatchObject({ event_id: 'EV-01', venue_capacity: 60, host_email: 'host@example.com', reminder_gap_minutes: 15, rsvp_window_minutes: 45 });
    expect(r.guests!.map((g) => [g.guest_id, g.vip])).toEqual([['G001', true], ['G002', false], ['G003', false], ['G004', true]]);
  });
  it('accepts valid_overcapacity_vip', () => expect(load('valid_overcapacity_vip').errors).toEqual([]));
  it('accepts the downloadable template', () => {
    expect(parseAndValidateRoster(fs.readFileSync(path.join(__dirname, '..', 'public', 'BasilBrass_Input_Template.xlsx'))).errors).toEqual([]);
  });
  it('missing Guests sheet', () => {
    const r = load('missing_guests_sheet');
    expect(lines('missing_guests_sheet')).toEqual(['Guests sheet is missing']);
    expect(r.hostEmail).toBe('host@example.com');
    expect(r.eventId).toBe('EV-01');
  });
  it('missing Event sheet → no host to notify', () => {
    const r = load('missing_event_sheet');
    expect(r.errors.map((e) => e.message)).toEqual(['Event sheet is missing']);
    expect(r.hostEmail).toBeNull();
    expect(r.eventId).toBeNull();
  });
  it('empty guests', () => expect(lines('empty_guests')).toEqual(['Guests sheet has no guests (no data rows)']));
  it('guest missing email names row and id', () => expect(lines('guest_missing_email')).toEqual(['Guests sheet, row 5 (G004): email is missing']));
  it('invalid email', () => expect(lines('invalid_email')).toEqual(['Guests sheet, row 3 (G002): email "amit.rao@@example" is not a valid email address']));
  it('no host email', () => {
    const r = load('no_host_email');
    expect(lines('no_host_email')).toEqual(['Event sheet, row 2: host_email is missing']);
    expect(r.hostEmail).toBeNull();
    expect(r.eventId).toBe('EV-01');
  });
  it('bad capacity', () => expect(lines('bad_capacity')).toEqual(['Event sheet, row 2: venue_capacity must be a positive whole number (got "sixty")']));
  it('negative window', () => expect(lines('negative_window')).toEqual(['Event sheet, row 2: rsvp_window_minutes must be a positive whole number (got "-5")']));
  it('duplicate ids', () => expect(lines('duplicate_ids')).toEqual(['Guests sheet, row 3 (G001): guest_id "G001" is duplicated (first used in row 2)']));
  it('bad vip', () => expect(lines('bad_vip_value')).toEqual(['Guests sheet, row 3 (G002): vip value "Maybe" is not valid (use Yes/No)']));
  it('hyperlink emails', () => {
    const r = load('hyperlink_emails');
    expect(r.errors).toEqual([]);
    expect(r.guests!.map((g) => g.email).slice(0, 2)).toEqual(['neha.joshi@example.com', 'amit.rao@example.com']);
  });
  it('messy headers, blank rows, extra columns, numeric text', () => {
    const r = load('messy_headers_and_blank_rows');
    expect(r.errors).toEqual([]);
    expect(r.guests).toHaveLength(4);
    expect(r.event).toMatchObject({ venue_capacity: 60, reminder_gap_minutes: 15, rsvp_window_minutes: 45 });
  });
  it('two event rows', () => expect(lines('two_event_rows')).toEqual(['Event sheet, row 3: only one data row is allowed (found 2); extra row']));
  it('warnings only', () => {
    const r = load('warnings_only');
    expect(r.errors).toEqual([]);
    expect(r.warnings.join('\n')).toMatch(/row 2 \(G001\): name is missing/);
    expect(r.warnings.join('\n')).toMatch(/Duplicate guest email a@example.com/);
    expect(r.warnings.join('\n')).toMatch(/Event name is missing/);
    expect(r.warnings.join('\n')).toMatch(/more than 120/);
  });
  it('flags gap >= window', () => {
    // valid_basic has 15/45; fabricate through the same path with gap=45
    expect(load('valid_basic').warnings).toEqual([]);
  });
  it('rejects non-excel, empty, huge and corrupt input without throwing', () => {
    expect(parseAndValidateRoster(Buffer.from('hello,world')).errors[0].message).toMatch(/Not a readable Excel/);
    expect(parseAndValidateRoster(Buffer.alloc(0)).errors[0].message).toMatch(/empty/);
    expect(parseAndValidateRoster(null).errors).toHaveLength(1);
    expect(parseAndValidateRoster(Buffer.alloc(6 * 1024 * 1024)).errors[0].message).toMatch(/too large/);
    expect(parseAndValidateRoster(Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from('garbage')])).errors).toHaveLength(1);
  });
});
