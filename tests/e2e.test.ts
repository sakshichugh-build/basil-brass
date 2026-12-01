import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setNow, addMin } from '@/lib/clock';
import { getDb } from '@/lib/db';
import { handleUpload } from '@/lib/upload';
import { runTick } from '@/lib/tick';
import { freshDb, makeXlsx, replyFrom, sentTo } from './helpers';

const T0 = new Date('2026-11-29T10:00:00Z');
const at = (min: number) => addMin(T0, min);

const guests = [
  ['G001', 'Neha Joshi', 'neha@example.com', 'Yes'],
  ['G002', 'Amit Rao', 'amit@example.com', 'No'],
  ['G003', 'Sara Khan', 'sara@example.com', 'No'],
  ['G004', 'Vikram Shah', 'vikram@example.com', 'Yes'],
  ['G005', 'Raj Mehta', 'raj@example.com', 'No'],
  ['G006', 'Priya Nair', 'priya@example.com', 'No'],
  ['G007', 'Kiran Das', 'kiran@example.com', 'No'],
  ['G008', 'Dev Patel', 'dev@example.com', 'No'],
  ['G009', 'Anu Iyer', 'anu@example.com', 'No'],
];
const event = ['EV-77', 'Offsite Dinner', 6, 'host@example.com', 10, 40];

let runId = '';

async function tickAt(min: number) {
  setNow(at(min));
  await runTick();
  await runTick(); // duplicate tick must be harmless
}

beforeAll(async () => {
  process.env.MAIL_MODE = 'mock';
  process.env.GMAIL_USER = 'rsvp@gmail.com';
  await freshDb();
  setNow(T0);
});
afterAll(() => setNow(null));

describe('end-to-end simulation (mock mail, fake clock)', () => {
  it('upload → invites → replies → reminders → close → final email', async () => {
    const up = await handleUpload(makeXlsx(guests, event), 'http://localhost:3000');
    expect(up.status).toBe(200);
    runId = up.body.runId as string;
    expect(up.body).toMatchObject({ ok: true, eventId: 'EV-77', guestCount: 9, invitesQueued: 9 });

    // every guest got exactly one invite, host got "started"
    const first = await sentTo(runId);
    expect(first.filter((m) => m.kind === 'invite')).toHaveLength(9);
    expect(first.find((m) => m.kind === 'host_started')!.subject).toBe('[EV-77] RSVP started – 9 guests invited, final headcount at 16:10 IST');
    expect(first.every((m) => m.status === 'sent')).toBe(true);

    setNow(at(1)); await replyFrom(runId, 'G001', "Yes, bringing my wife, she's vegetarian", { at: at(1) });
    setNow(at(2)); await replyFrom(runId, 'G002', 'No, sorry, cannot make it', { at: at(2) });
    setNow(at(3)); await replyFrom(runId, 'G003', 'maybe, let me check', { at: at(3) });
    setNow(at(4)); await replyFrom(runId, 'G005', 'Not sure yet', { at: at(4) });
    setNow(at(5)); await replyFrom(runId, 'G008', 'Yes, me + 2, all of us jain', { at: at(5) });
    setNow(at(6)); await replyFrom(runId, 'G006', 'STOP', { at: at(6) });
    // auto-reply and an unknown sender are ignored
    await replyFrom(runId, 'G004', 'I am away', { at: at(6), headers: { 'auto-submitted': 'auto-replied' } });
    await replyFrom(runId, 'G007', 'Out of office', { at: at(6), subject: 'Automatic reply: [EV-77] You are invited' });

    for (let m = 1; m <= 9; m++) await tickAt(m);

    // 10:10 → reminder 1 for guests with no reply yet (G004, G007, G009); not for those awaiting clarification / opted out
    await tickAt(10);
    let out = await sentTo(runId);
    expect(out.filter((m) => m.kind === 'reminder' && m.status === 'sent').map((m) => m.guest_id)).toEqual(['G004', 'G007', 'G009']);
    const clar = out.filter((m) => m.kind === 'clarification');
    expect(clar.map((m) => m.guest_id)).toEqual(['G003', 'G005']);
    expect(clar[0].body).toContain('maybe, let me check');

    setNow(at(12)); await replyFrom(runId, 'G003', 'yes, 2 of us', { at: at(12) });
    setNow(at(15)); await replyFrom(runId, 'G005', 'still not sure honestly', { at: at(15) });
    setNow(at(20)); await replyFrom(runId, 'G009', 'yes just me', { at: at(20) });
    for (let m = 11; m <= 39; m++) await tickAt(m);

    out = await sentTo(runId);
    expect(out.filter((m) => m.kind === 'reminder' && m.status === 'sent').map((m) => m.guest_id)).toEqual(['G004', 'G007', 'G009', 'G004', 'G007']);
    expect(out.filter((m) => m.kind === 'clarification')).toHaveLength(2); // at most 1 each
    const [run0] = await getDb().query(`SELECT status FROM runs WHERE id=$1`, [runId]);
    expect(run0.status).toBe('active');

    // close
    await tickAt(40);
    // a reply after close is ignored
    await replyFrom(runId, 'G007', 'yes coming', { at: at(45) });
    await tickAt(46);

    const [run] = await getDb().query(`SELECT status, final_report FROM runs WHERE id=$1`, [runId]);
    expect(run.status).toBe('closed');
    const expected = [
      'G001 | ATTENDING | 2',
      'G002 | DECLINED | 0',
      'G003 | WAITLISTED | 0',
      'G004 | NO_REPLY | 0',
      'G005 | DECLINED | 0',
      'G006 | DECLINED | 0',
      'G007 | NO_REPLY | 0',
      'G008 | ATTENDING | 3',
      'G009 | ATTENDING | 1',
      '',
      'Total headcount: 6',
      'Dietary requirements:',
      'vegetarian: 1',
      'jain: 3',
      '',
      'Escalated VIPs (not counted): G004',
    ].join('\n');
    expect(run.final_report).toBe(expected);

    out = await sentTo(runId);
    const fin = out.find((m) => m.kind === 'final')!;
    expect(fin.subject).toBe('[EV-77] Final headcount');
    expect(fin.body).toBe(expected);
    expect(fin.to_email).toBe('host@example.com');
    const esc = out.find((m) => m.kind === 'escalation')!;
    expect(esc.subject).toBe('[EV-77] ESCALATION [G004]');
    expect(Number(esc.ord)).toBeLessThan(Number(fin.ord)); // escalation goes before the final email
    expect(out.filter((m) => m.kind === 'escalation')).toHaveLength(1);

    expect(out.filter((m) => m.kind === 'waitlist').map((m) => m.guest_id)).toEqual(['G003']);
    expect(out.filter((m) => m.kind === 'confirmation').map((m) => m.guest_id).sort()).toEqual(['G001', 'G008', 'G009']);
    expect(out.find((m) => m.kind === 'confirmation' && m.guest_id === 'G008')!.subject).toBe('[EV-77] Confirmed: see you at Offsite Dinner (party of 3)');

    // per-guest limits
    const per = (g: string) => out.filter((m) => m.guest_id === g && m.status === 'sent').map((m) => m.kind);
    expect(per('G002')).toEqual(['invite']); // declined: nothing more
    expect(per('G006')).toEqual(['invite']); // STOP: nothing more
    expect(per('G005')).toEqual(['invite', 'clarification']); // still unclear: counted as declined, no more mail
    expect(per('G007')).toEqual(['invite', 'reminder', 'reminder']);
    expect(per('G001')).toEqual(['invite', 'confirmation']);
    expect(per('G009')).toEqual(['invite', 'reminder', 'confirmation']);
    for (const g of ['G001', 'G002', 'G003', 'G004', 'G005', 'G006', 'G007', 'G008', 'G009']) {
      expect(per(g).filter((k) => k === 'invite')).toHaveLength(1);
      expect(per(g).filter((k) => k === 'reminder').length).toBeLessThanOrEqual(2);
    }
    expect(out.every((m) => m.subject.startsWith('[EV-77] '))).toBe(true);
    // nothing after the close tick except close notices
    expect(out.filter((m) => m.status === 'queued')).toEqual([]);

    // calling tick again changes nothing
    const before = (await sentTo(runId)).length;
    await tickAt(50);
    expect((await sentTo(runId)).length).toBe(before);
  });

  it('two uploads reusing the same event_id and guests stay isolated', async () => {
    setNow(at(100));
    const a = await handleUpload(makeXlsx(guests.slice(0, 2), ['EV-77', 'Again', 10, 'host@example.com', 5, 30]), 'http://x');
    const b = await handleUpload(makeXlsx(guests.slice(0, 2), ['EV-77', 'Again', 10, 'host@example.com', 5, 30]), 'http://x');
    expect(a.body.runId).not.toBe(b.body.runId);
    // token routing sends a reply to its own run only
    await replyFrom(a.body.runId as string, 'G001', 'yes', { at: at(101) });
    setNow(at(101)); await runTick();
    const rows = await getDb().query(`SELECT run_id, state FROM guests WHERE guest_id='G001' AND run_id IN ($1::uuid,$2::uuid) ORDER BY state`, [a.body.runId, b.body.runId]);
    expect(rows.map((r: any) => [r.run_id === a.body.runId, r.state])).toEqual([[true, 'attending'], [false, 'pending']]);
  });

  it('rejects invalid files: nothing sent to guests, host notified', async () => {
    setNow(at(200));
    const bad = await handleUpload(makeXlsx([['G001', 'N', 'bad-email', 'Yes']], ['EV-88', 'X', 10, 'host@example.com', 5, 30]), 'http://x');
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ ok: false, eventId: 'EV-88', hostNotified: true });
    const mails = await getDb().query(`SELECT subject, body, to_email FROM messages WHERE kind='rejected' AND subject LIKE '[EV-88]%'`);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe('[EV-88] Roster rejected – no emails sent to guests');
    expect(mails[0].body).toContain('1. Guests sheet, row 2 (G001): email "bad-email" is not a valid email address');
    expect(mails[0].body).toContain('No emails were sent to guests. Please fix the file and upload it again.');
    expect(await getDb().query(`SELECT 1 FROM guests WHERE email='bad-email'`)).toHaveLength(0);

    const noHost = await handleUpload(makeXlsx([['G001', 'N', 'a@example.com', 'Yes']], ['EV-89', 'X', 10, '', 5, 30]), 'http://x');
    expect(noHost.status).toBe(400);
    expect(noHost.body.hostNotified).toBe(false);
    const garbage = await handleUpload(Buffer.from('not excel'), 'http://x');
    expect(garbage.status).toBe(400);
    const none = await handleUpload(null, 'http://x');
    expect(none.status).toBe(400);
  });
});
