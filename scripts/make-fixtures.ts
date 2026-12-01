// Generates fixtures/*.xlsx and public/BasilBrass_Input_Template.xlsx.  Run: npm run fixtures
import * as XLSX from 'xlsx';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const GH = ['guest_id', 'name', 'email', 'vip'];
const EH = ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'];
type Row = (string | number | boolean | null | { v: string; l: { Target: string } })[];

const guests: Row[] = [
  ['G001', 'Neha Joshi', 'neha.joshi@example.com', 'Yes'],
  ['G002', 'Amit Rao', 'amit.rao@example.com', 'No'],
  ['G003', 'Sara Khan', 'sara.khan@example.com', 'No'],
  ['G004', 'Vikram Shah', 'vikram.shah@example.com', 'Yes'],
];
const event: Row = ['EV-01', 'Annual Client Dinner', 60, 'host@example.com', 15, 45];

function sheetOf(rows: Row[]): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  let maxC = 0;
  rows.forEach((r, ri) => r.forEach((c, ci) => {
    if (c === null || c === '') return;
    const addr = XLSX.utils.encode_cell({ r: ri, c: ci });
    if (typeof c === 'object') ws[addr] = { t: 's', v: c.v, l: { Target: c.l.Target } };
    else if (typeof c === 'number') ws[addr] = { t: 'n', v: c };
    else if (typeof c === 'boolean') ws[addr] = { t: 'b', v: c };
    else ws[addr] = { t: 's', v: c };
    maxC = Math.max(maxC, ci);
  }));
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(rows.length - 1, 0), c: maxC } });
  return ws;
}

function book(file: string, sheets: [string, Row[]][]) {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(wb, sheetOf(rows), n);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  XLSX.writeFile(wb, file);
}

const std = (g: Row[] = guests, e: Row[] = [event], gh: string[] = GH, eh: string[] = EH): [string, Row[]][] => [['Guests', [gh, ...g]], ['Event', [eh, ...e]]];
const ev = (patch: Record<number, Row[number]>): Row => event.map((v, i) => (i in patch ? patch[i] : v));
const F = (n: string) => path.join(root, 'fixtures', n + '.xlsx');

book(path.join(root, 'public', 'BasilBrass_Input_Template.xlsx'), std());
book(F('valid_basic'), std());
book(F('valid_overcapacity_vip'), std([
  ['G001', 'Neha Joshi', 'neha.joshi@example.com', 'No'], ['G002', 'Amit Rao', 'amit.rao@example.com', 'Yes'],
  ['G003', 'Sara Khan', 'sara.khan@example.com', 'No'], ['G004', 'Vikram Shah', 'vikram.shah@example.com', 'Yes'],
], [ev({ 2: 3 })]));
book(F('missing_guests_sheet'), [['Event', [EH, event]]]);
book(F('missing_event_sheet'), [['Guests', [GH, ...guests]]]);
book(F('empty_guests'), std([]));
book(F('guest_missing_email'), std([guests[0], guests[1], guests[2], ['G004', 'Vikram Shah', '', 'Yes']]));
book(F('invalid_email'), std([guests[0], ['G002', 'Amit Rao', 'amit.rao@@example', 'No'], guests[2], guests[3]]));
book(F('no_host_email'), std(guests, [ev({ 3: '' })]));
book(F('bad_capacity'), std(guests, [ev({ 2: 'sixty' })]));
book(F('negative_window'), std(guests, [ev({ 5: -5 })]));
book(F('duplicate_ids'), std([guests[0], ['G001', 'Amit Rao', 'amit.rao@example.com', 'No'], guests[2], guests[3]]));
book(F('bad_vip_value'), std([guests[0], ['G002', 'Amit Rao', 'amit.rao@example.com', 'Maybe'], guests[2], guests[3]]));
book(F('hyperlink_emails'), std([
  ['G001', 'Neha Joshi', { v: 'neha.joshi@example.com', l: { Target: 'mailto:neha.joshi@example.com' } }, 'Yes'],
  ['G002', 'Amit Rao', { v: 'Email Amit', l: { Target: 'mailto:amit.rao@example.com?subject=hi' } }, 'No'],
  guests[2], guests[3],
]));
book(F('messy_headers_and_blank_rows'), [
  [' GUESTS ', [[], ['Guest ID', ' Name ', 'EMAIL', 'VIP', 'notes'], ...guests.map((g, i) => [...g, 'x'] as Row), [], [null, null, null, null, 'stray']]],
  ['event', [[], eh2(), ['EV-01', 'Annual Client Dinner', '60.0', 'host@example.com', ' 15', 45.0], []]],
]);
function eh2(): Row { return ['EVENT_ID', 'Event Name', 'venue capacity', 'Host Email', 'reminder gap minutes', 'RSVP_Window_Minutes']; }
book(F('two_event_rows'), std(guests, [event, ev({ 0: 'EV-02' })]));
// extras used by tests
book(F('warnings_only'), std([['G001', '', 'a@example.com', 'No'], ['G002', 'Amit', 'a@example.com', 'No']], [ev({ 1: '', 4: 60, 5: 130 })]));
console.log('fixtures written');
