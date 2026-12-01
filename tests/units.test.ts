import { describe, it, expect } from 'vitest';
import { allocate, type AllocGuest } from '@/lib/allocate';
import { buildFinalReport, type ReportGuest } from '@/lib/report';
import { applyClassification, reminderEligible, dueReminderSlot } from '@/lib/rules';
import { fallbackClassify } from '@/lib/fallbackClassifier';
import { postCheck, AiUnavailable } from '@/lib/ai';
import { stripQuoted, isAutoReply, isBounce, isOptOut, tokensIn } from '@/lib/replies';
import * as mail from '@/lib/emails';
import { normalizeDiet } from '@/lib/dietary';
import type { Classification, Guest, Run } from '@/lib/types';

const d = (min: number) => new Date(Date.UTC(2026, 10, 29, 10, min));
const ag = (id: string, o: Partial<AllocGuest> = {}): AllocGuest => ({ id, vip: false, row_order: Number(id.slice(1)), state: 'attending', plus_ones: 0, yes_at: d(1), ...o });

describe('allocate', () => {
  it('VIPs first, then earliest reply, then roster order', () => {
    const gs = [ag('G1', { yes_at: d(1) }), ag('G2', { yes_at: d(5), vip: true }), ag('G3', { yes_at: d(2) })];
    expect(allocate(1, gs).map((x) => x.status)).toEqual(['WAITLISTED', 'ATTENDING', 'WAITLISTED']); // VIP beats earlier replies
    expect(allocate(2, gs).map((x) => x.status)).toEqual(['ATTENDING', 'ATTENDING', 'WAITLISTED']); // then earliest reply (G1 before G3)
  });
  it('roster order breaks ties', () => {
    const r = allocate(1, [ag('G1'), ag('G2')]);
    expect(r.map((x) => x.status)).toEqual(['ATTENDING', 'WAITLISTED']);
  });
  it('skips a party that does not fit and keeps checking later ones; never splits', () => {
    const r = allocate(4, [ag('G1', { plus_ones: 2, yes_at: d(1) }), ag('G2', { plus_ones: 2, yes_at: d(2) }), ag('G3', { yes_at: d(3) })]);
    expect(r.map((x) => [x.status, x.count])).toEqual([['ATTENDING', 3], ['WAITLISTED', 0], ['ATTENDING', 1]]);
  });
  it('capacity smaller than every party → all waitlisted, total 0', () => {
    const r = allocate(1, [ag('G1', { plus_ones: 1 }), ag('G2', { plus_ones: 2 })]);
    expect(r.every((x) => x.status === 'WAITLISTED' && x.count === 0)).toBe(true);
  });
  it('never exceeds capacity', () => {
    for (let cap = 1; cap < 12; cap++) {
      const gs = Array.from({ length: 8 }, (_, i) => ag('G' + (i + 1), { plus_ones: i % 4, vip: i % 3 === 0, yes_at: d(i % 5) }));
      expect(allocate(cap, gs).reduce((s, x) => s + x.count, 0)).toBeLessThanOrEqual(cap);
    }
  });
  it('maps other states', () => {
    const r = allocate(10, [ag('G1', { state: 'pending' }), ag('G2', { state: 'declined' }), ag('G3', { state: 'unresolved' }), ag('G4', { state: 'awaiting_clarification' })]);
    expect(r.map((x) => x.status)).toEqual(['NO_REPLY', 'DECLINED', 'DECLINED', 'DECLINED']);
  });
});

describe('buildFinalReport', () => {
  const g = (id: string, n: number, status: ReportGuest['final_status'], count: number, o: Partial<ReportGuest> = {}): ReportGuest =>
    ({ guest_id: id, vip: false, row_order: n, final_status: status, final_count: count, dietary: [], ...o });
  it('matches the exact format (snapshot)', () => {
    const out = buildFinalReport({}, [
      g('G003', 3, 'WAITLISTED', 0), g('G004', 4, 'NO_REPLY', 0, { vip: true }),
      g('G001', 1, 'ATTENDING', 2, { dietary: [{ requirement: 'jain', count: 1 }, { requirement: 'vegetarian', count: 1 }] }),
      g('G002', 2, 'DECLINED', 0),
    ]);
    expect(out).toMatchInlineSnapshot(`
      "G001 | ATTENDING | 2
      G002 | DECLINED | 0
      G003 | WAITLISTED | 0
      G004 | NO_REPLY | 0

      Total headcount: 2
      Dietary requirements:
      vegetarian: 1
      jain: 1

      Escalated VIPs (not counted): G004"
    `);
  });
  it('says none when there are no dietary needs and omits the escalation line', () => {
    const out = buildFinalReport({}, [g('G001', 1, 'ATTENDING', 1), g('G002', 2, 'DECLINED', 0)]);
    expect(out).toBe('G001 | ATTENDING | 1\nG002 | DECLINED | 0\n\nTotal headcount: 1\nDietary requirements: none');
    expect(out).not.toContain('Escalated');
  });
  it('no "|" after the guest block; ignores dietary of non-attending guests; clamps counts to party size', () => {
    const out = buildFinalReport({}, [
      g('G001', 1, 'ATTENDING', 1, { dietary: [{ requirement: 'vegan', count: 5 }] }),
      g('G002', 2, 'DECLINED', 0, { dietary: [{ requirement: 'halal', count: 1 }] }),
    ]);
    expect(out).toContain('vegan: 1');
    expect(out).not.toContain('halal');
    expect(out.split('\n\n').slice(1).join('\n\n')).not.toContain('|');
  });
  it('all-declined and empty-attendance still produce a valid report', () => {
    expect(buildFinalReport({}, [g('G001', 1, 'DECLINED', 0)])).toContain('Total headcount: 0');
  });
});

const base = (o: Partial<Guest> = {}): Guest => ({
  id: 'x', run_id: 'r', guest_id: 'G1', name: 'N', email: 'a@x.com', vip: false, row_order: 1, token: 't', state: 'pending', plus_ones: 0, dietary: [],
  do_not_email: false, bounced: false, reminders_sent: 0, clarification_sent: false, yes_at: null, last_reply_at: null, final_status: null, final_count: null, ...o,
});
const cls = (o: Partial<Classification> = {}): Classification => ({ attendance: 'yes', plus_ones: 0, plus_ones_clear: true, dietary: [], opt_out: false, confidence: 0.9, reason: '', ...o });

describe('applyClassification', () => {
  it('clear yes → attending, queue time = this reply', () => {
    const { patch, clarify } = applyClassification(base(), cls({ plus_ones: 2 }), d(3));
    expect(patch).toMatchObject({ state: 'attending', plus_ones: 2, yes_at: d(3) });
    expect(clarify).toBe(false);
  });
  it('a later yes keeps the earlier queue time; a change of answer wins', () => {
    expect(applyClassification(base({ state: 'attending', yes_at: d(1) }), cls({ plus_ones: 1 }), d(9)).patch.yes_at).toEqual(d(1));
    expect(applyClassification(base({ state: 'attending', yes_at: d(1) }), cls({ attendance: 'no' }), d(9)).patch).toMatchObject({ state: 'declined', yes_at: null });
    expect(applyClassification(base({ state: 'declined' }), cls(), d(9)).patch).toMatchObject({ state: 'attending', yes_at: d(9) });
  });
  it('maybe → one clarification, then unresolved', () => {
    const a = applyClassification(base(), cls({ attendance: 'maybe' }), d(1));
    expect(a.clarify).toBe(true);
    expect(a.patch).toMatchObject({ state: 'awaiting_clarification', clarification_sent: true });
    const b = applyClassification(base({ state: 'awaiting_clarification', clarification_sent: true }), cls({ attendance: 'unclear' }), d(2));
    expect(b.clarify).toBe(false);
    expect(b.patch.state).toBe('unresolved');
  });
  it('yes with unclear party size is clarified', () => {
    expect(applyClassification(base(), cls({ plus_ones_clear: false }), d(1)).clarify).toBe(true);
  });
  it('opt-out: counted if clear yes, otherwise unresolved without clarification', () => {
    expect(applyClassification(base(), cls({ opt_out: true }), d(1)).patch).toMatchObject({ state: 'attending', do_not_email: true });
    const u = applyClassification(base(), cls({ attendance: 'unclear', opt_out: true }), d(1));
    expect(u.clarify).toBe(false);
    expect(u.patch).toMatchObject({ state: 'unresolved', do_not_email: true });
  });
  it('an unclear reply never overrides an earlier clear answer', () => {
    const r = applyClassification(base({ state: 'attending', clarification_sent: false }), cls({ attendance: 'maybe' }), d(5));
    expect(r.clarify).toBe(false);
    expect(r.patch.state).toBeUndefined();
  });
});

describe('eligibility', () => {
  it('reminders only for guests with no reply at all', () => {
    expect(reminderEligible(base())).toBe(true);
    for (const o of [{ state: 'attending' }, { state: 'declined' }, { state: 'awaiting_clarification' }, { do_not_email: true }, { bounced: true }, { last_reply_at: d(1) }, { reminders_sent: 2 }] as Partial<Guest>[])
      expect(reminderEligible(base(o))).toBe(false);
  });
  it('reminder slots fire at t0+gap and t0+2gap, only before close', () => {
    const run = { t0: d(0), closes_at: d(45), reminder_gap_min: 15, reminders_sent: 0 };
    expect(dueReminderSlot(run, d(14))).toBeNull();
    expect(dueReminderSlot(run, d(15))).toBe(1);
    expect(dueReminderSlot({ ...run, reminders_sent: 1 }, d(29))).toBeNull();
    expect(dueReminderSlot({ ...run, reminders_sent: 1 }, d(30))).toBe(2);
    expect(dueReminderSlot({ ...run, reminders_sent: 2 }, d(44))).toBeNull(); // max two
    expect(dueReminderSlot({ ...run, reminders_sent: 1 }, d(46))).toBeNull(); // after close
    expect(dueReminderSlot({ ...run, reminder_gap_min: 45 }, d(44))).toBeNull(); // gap >= window: none fit
    expect(dueReminderSlot({ ...run, reminder_gap_min: 45 }, d(45))).toBeNull();
  });
});

describe('fallback classifier', () => {
  const c = (t: string) => fallbackClassify(t);
  it('yes / plus-ones', () => {
    expect(c('Yes')).toMatchObject({ attendance: 'yes', plus_ones: 0, plus_ones_clear: true });
    expect(c('Will bring my wife')).toMatchObject({ attendance: 'yes', plus_ones: 1, plus_ones_clear: true });
    expect(c('Me + 2')).toMatchObject({ attendance: 'yes', plus_ones: 2 });
    expect(c("We'll be 4")).toMatchObject({ attendance: 'yes', plus_ones: 3 });
    expect(c('yes +1')).toMatchObject({ attendance: 'yes', plus_ones: 1 });
    expect(c('haan aa raha hoon')).toMatchObject({ attendance: 'yes', plus_ones: 0 });
    expect(c('Yes, 3 of us')).toMatchObject({ plus_ones: 2 });
  });
  it('no / maybe / unclear party size', () => {
    expect(c('No')).toMatchObject({ attendance: 'no' });
    expect(c("Sorry, can't make it")).toMatchObject({ attendance: 'no' });
    expect(c('nahi aa paunga')).toMatchObject({ attendance: 'no' });
    expect(c('not coming')).toMatchObject({ attendance: 'no' });
    expect(c('will try to come')).toMatchObject({ attendance: 'maybe' });
    expect(c('maybe')).toMatchObject({ attendance: 'maybe' });
    expect(c('Coming with family')).toMatchObject({ attendance: 'yes', plus_ones_clear: false });
    expect(c('no problem, I will be there')).toMatchObject({ attendance: 'yes' });
    expect(c('What time is it?').attendance).toBe('unclear');
  });
  it('dietary and opt-out', () => {
    expect(c("yes, I'm vegetarian").dietary).toEqual([{ requirement: 'vegetarian', count: 1 }]);
    expect(c('Yes, both of us vegetarian + 1').dietary).toEqual([{ requirement: 'vegetarian', count: 2 }]);
    expect(c('yes, nut allergy and gluten free').dietary.map((x) => x.requirement).sort()).toEqual(['gluten-free', 'nut allergy']);
    expect(c('STOP').opt_out).toBe(true);
    expect(c('yes but please unsubscribe me')).toMatchObject({ attendance: 'yes', opt_out: true });
    expect(c('Yes I am coming').opt_out).toBe(false);
  });
});

describe('post-AI checks', () => {
  const ok = { attendance: 'yes', plus_ones: 1, plus_ones_clear: true, dietary: [{ requirement: 'Veg', count: 1 }], opt_out: false, confidence: 0.9, reason: 'x' };
  it('passes valid output and normalises dietary labels', () => {
    expect(postCheck(ok, 'yes').dietary).toEqual([{ requirement: 'vegetarian', count: 1 }]);
  });
  it('low confidence → unclear', () => expect(postCheck({ ...ok, confidence: 0.59 }, 'yes').attendance).toBe('unclear'));
  it('plus_ones outside 0..10 or non-integer → unclear size', () => {
    for (const p of [-1, 11, 1.5]) expect(postCheck({ ...ok, plus_ones: p }, 'yes').plus_ones_clear).toBe(false);
    expect(postCheck({ ...ok, plus_ones: 10 }, 'yes').plus_ones_clear).toBe(true);
  });
  it('STOP regex overrides the model', () => expect(postCheck({ ...ok, opt_out: false }, 'yes but stop emailing me').opt_out).toBe(true));
  it('invalid JSON shape is an AI failure (retry / fallback)', () => {
    expect(() => postCheck({ attendance: 'definitely' }, 'x')).toThrow(AiUnavailable);
    expect(() => postCheck(null, 'x')).toThrow(AiUnavailable);
  });
});

describe('inbound helpers', () => {
  it('strips quoted text and signatures', () => {
    expect(stripQuoted('Yes, coming!\n\nOn Mon, 3 Nov 2026 at 10:00, Basil <a@b.com> wrote:\n> You are invited')).toBe('Yes, coming!');
    expect(stripQuoted('No\n> quoted\n-----Original Message-----\nFrom: x')).toBe('No');
    expect(stripQuoted('Yes +1\n-- \nNeha')).toBe('Yes +1');
    expect(stripQuoted('Yes\n\nSent from my iPhone')).toBe('Yes');
    expect(stripQuoted('Count me in\n\nFrom: Basil\nSent: Monday\nTo: me\nSubject: hi\nbody')).toBe('Count me in');
    expect(stripQuoted('> only quoted text here')).toBe('> only quoted text here');
  });
  it('detects auto-replies, bounces, opt-outs, tokens', () => {
    const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] });
    expect(isAutoReply(h({ 'auto-submitted': 'auto-replied' }), 'Re: x', 'a@b.com')).toBe(true);
    expect(isAutoReply(h({ precedence: 'bulk' }), 'x', 'a@b.com')).toBe(true);
    expect(isAutoReply(h({}), 'Automatic reply: hi', 'a@b.com')).toBe(true);
    expect(isAutoReply(h({}), 'Out of office: hi', 'a@b.com')).toBe(true);
    expect(isAutoReply(h({}), 'Re: [EV-01] invite', 'a@b.com')).toBe(false);
    expect(isBounce('MAILER-DAEMON@googlemail.com', 'Delivery Status Notification (Failure)', h({}))).toBe(true);
    expect(isBounce('neha@example.com', 'Re: hi', h({}))).toBe(false);
    for (const t of ['stop', 'Unsubscribe me', 'please remove me', "don't email me again", 'leave me alone']) expect(isOptOut(t)).toBe(true);
    expect(isOptOut('see you there')).toBe(false);
    expect(tokensIn(['Basil <basil+ab12cd34@gmail.com>', 'x@y.com'])).toEqual(['ab12cd34']);
  });
});

describe('email subjects', () => {
  const run = { id: 'r', event_id: 'EV-01', event_name: 'Annual Client Dinner', venue_capacity: 60, host_email: 'h@x.com', reminder_gap_min: 15, window_min: 45, closes_at: d(45), t0: d(0) } as unknown as Run;
  const g = base({ guest_id: 'G004', name: '' });
  it('all start with [event_id] and use the specified wording', () => {
    expect(mail.invite(run, g).subject).toBe("[EV-01] You're invited: Annual Client Dinner – please RSVP");
    expect(mail.reminder(run, g, 1).subject).toBe('[EV-01] Reminder: please RSVP for Annual Client Dinner');
    expect(mail.clarification(run, g, 'maybe').subject).toBe('[EV-01] Quick question about your RSVP for Annual Client Dinner');
    expect(mail.waitlist(run, g).subject).toBe("[EV-01] You're on the waitlist for Annual Client Dinner");
    expect(mail.confirmation(run, g, 2).subject).toBe('[EV-01] Confirmed: see you at Annual Client Dinner (party of 2)');
    expect(mail.started(run, 4, []).subject).toBe('[EV-01] RSVP started – 4 guests invited, final headcount at 16:15 IST');
    expect(mail.rejected('EV-01', ['x']).subject).toBe('[EV-01] Roster rejected – no emails sent to guests');
    expect(mail.rejected(null, ['x']).subject).toBe('[NO-EVENT-ID] Roster rejected – no emails sent to guests');
    expect(mail.escalation(run, g).subject).toBe('[EV-01] ESCALATION [G004]');
    expect(mail.finalHeadcount(run, 'x').subject).toBe('[EV-01] Final headcount');
  });
  it('uses "Guest" for a missing name and mentions STOP + own words', () => {
    const b = mail.invite(run, g).body;
    expect(b).toContain('Hi Guest,');
    expect(b).toContain('reply to this email in your own words');
    expect(b).toContain('Reply STOP');
  });
  it('dietary normalisation', () => {
    expect(normalizeDiet('Pure Veg')).toBe('vegetarian');
    expect(normalizeDiet('no shellfish')).toBe('no seafood');
    expect(normalizeDiet('Peanut allergy')).toBe('nut allergy');
    expect(normalizeDiet('Keto')).toBe('keto');
  });
});
