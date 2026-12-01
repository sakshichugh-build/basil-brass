import { fullIST, hhmmIST } from './clock';
import type { Guest, Run } from './types';

export const subj = (eventId: string, rest: string) => `[${eventId}] ${rest}`;
const evName = (r: Pick<Run, 'event_name' | 'event_id'>) => r.event_name || r.event_id;
const who = (g: Pick<Guest, 'name'>) => g.name || 'Guest';
export interface Mail { subject: string; body: string }

const FOOTER = '\n\nReply STOP if you don\'t want further emails.\n\nBasil & Brass Events';

export function invite(r: Run, g: Guest): Mail {
  return {
    subject: subj(r.event_id, `You're invited: ${evName(r)} – please RSVP`),
    body:
`Hi ${who(g)},

You're invited to ${evName(r)}.

Please let us know three things:
1. Are you coming? (yes / no)
2. Are you bringing anyone? If so, how many people?
3. Any dietary requirements (for you or your guests)?

Just reply to this email in your own words, for example "Yes, I'll bring my wife, she's vegetarian".
We need your reply by ${fullIST(r.closes_at)}.${FOOTER}`,
  };
}

export function reminder(r: Run, g: Guest, n: number): Mail {
  return {
    subject: subj(r.event_id, `Reminder: please RSVP for ${evName(r)}`),
    body:
`Hi ${who(g)},

A quick reminder (${n} of 2): we haven't heard from you about ${evName(r)} yet.

Are you coming, are you bringing anyone (how many), and any dietary requirements? Just reply to this email in your own words.
We need your reply by ${fullIST(r.closes_at)}.${FOOTER}`,
  };
}

export function clarification(r: Run, g: Guest, quoted: string): Mail {
  return {
    subject: subj(r.event_id, `Quick question about your RSVP for ${evName(r)}`),
    body:
`Hi ${who(g)},

Thanks for your reply. You wrote:
"${quoted.slice(0, 500)}"

We couldn't tell for sure, so could you please reply with:
1. A clear yes or no, and
2. The total number of people coming, including you.

Just reply to this email in your own words.${FOOTER}`,
  };
}

export function waitlist(r: Run, g: Guest): Mail {
  return {
    subject: subj(r.event_id, `You're on the waitlist for ${evName(r)}`),
    body:
`Hi ${who(g)},

Thank you for your RSVP. The venue is full, so we couldn't give you a seat for ${evName(r)}. You're on the waitlist, and we'll be in touch if a place opens up.

Basil & Brass Events`,
  };
}

export function confirmation(r: Run, g: Guest, party: number): Mail {
  return {
    subject: subj(r.event_id, `Confirmed: see you at ${evName(r)} (party of ${party})`),
    body:
`Hi ${who(g)},

You're confirmed for ${evName(r)}: a party of ${party}. We look forward to seeing you!

Basil & Brass Events`,
  };
}

export function started(r: Run, n: number, warnings: string[]): Mail {
  return {
    subject: subj(r.event_id, `RSVP started – ${n} guests invited, final headcount at ${hhmmIST(r.closes_at)} IST`),
    body:
`Your roster for ${evName(r)} was accepted. ${n} guests have been invited.
RSVP window closes at ${fullIST(r.closes_at)}; the final headcount will be emailed to you then.
Venue capacity: ${r.venue_capacity}.
${warnings.length ? `\nWarnings:\n${warnings.map((w, i) => `${i + 1}. ${w}`).join('\n')}\n` : ''}
Basil & Brass Events`,
  };
}

export function rejected(eventId: string | null, errorLines: string[]): Mail {
  return {
    subject: subj(eventId || 'NO-EVENT-ID', 'Roster rejected – no emails sent to guests'),
    body:
`We could not accept your roster. Problems found:

${errorLines.map((l, i) => `${i + 1}. ${l}`).join('\n')}

No emails were sent to guests. Please fix the file and upload it again.`,
  };
}

export function escalation(r: Run, g: Guest): Mail {
  return {
    subject: subj(r.event_id, `ESCALATION [${g.guest_id}]`),
    body:
`VIP ${who(g)} (${g.guest_id}, ${g.email}) never replied after the invite and ${g.reminders_sent} reminder${g.reminders_sent === 1 ? '' : 's'}.
They are NOT counted in the headcount. Whether to follow up personally is your call.`,
  };
}

export function finalHeadcount(r: Run, report: string): Mail {
  return { subject: subj(r.event_id, 'Final headcount'), body: report };
}
