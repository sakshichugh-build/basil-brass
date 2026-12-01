import type { Classification, Diet, Guest, GuestState } from './types';

type G = Pick<Guest, 'state' | 'plus_ones' | 'yes_at' | 'do_not_email' | 'clarification_sent' | 'dietary' | 'last_reply_at' | 'bounced' | 'reminders_sent'>;

export interface GuestPatch {
  state?: GuestState; plus_ones?: number; yes_at?: Date | null; do_not_email?: boolean;
  clarification_sent?: boolean; dietary?: Diet[]; last_reply_at: Date;
}

/**
 * Apply one classified reply to a guest. Pure. Returns the column changes and whether to send the single clarification.
 * - Latest clear answer wins; the queue time (yes_at) is the time of the reply that made them a yes.
 * - An unclear reply never overrides an earlier clear answer.
 * - Unclear when we cannot / may no longer ask (opt-out, clarification already used) → 'unresolved' (counts as not attending).
 */
export function applyClassification(g: G, c: Classification, receivedAt: Date): { patch: GuestPatch; clarify: boolean } {
  const patch: GuestPatch = { last_reply_at: receivedAt };
  const doNotEmail = g.do_not_email || c.opt_out;
  if (doNotEmail && !g.do_not_email) patch.do_not_email = true;
  if (c.dietary.length) patch.dietary = c.dietary;

  if (c.attendance === 'yes' && c.plus_ones_clear) {
    patch.state = 'attending';
    patch.plus_ones = c.plus_ones;
    patch.yes_at = g.state === 'attending' && g.yes_at ? g.yes_at : receivedAt;
    return { patch, clarify: false };
  }
  if (c.attendance === 'no') {
    patch.state = 'declined';
    patch.plus_ones = 0;
    patch.yes_at = null;
    return { patch, clarify: false };
  }
  // maybe / unclear / yes with unclear party size
  if (g.state === 'attending' || g.state === 'declined') return { patch, clarify: false };
  if (!g.clarification_sent && !doNotEmail) {
    patch.state = 'awaiting_clarification';
    patch.clarification_sent = true;
    return { patch, clarify: true };
  }
  patch.state = 'unresolved';
  return { patch, clarify: false };
}

/** A reminder may go only to a guest with no reply at all, who has not opted out or bounced. */
export function reminderEligible(g: G, maxReminders = 2): boolean {
  return g.state === 'pending' && !g.last_reply_at && !g.do_not_email && !g.bounced && g.reminders_sent < maxReminders;
}

/**
 * Which reminder slot (1 or 2) is due now, or null. Slot k is at t0 + k*gap and only counts if it is before close.
 */
export function dueReminderSlot(
  run: { t0: Date; closes_at: Date; reminder_gap_min: number; reminders_sent: number }, now: Date,
): 1 | 2 | null {
  const k = run.reminders_sent + 1;
  if (k > 2) return null;
  const at = run.t0.getTime() + k * run.reminder_gap_min * 60000;
  if (at >= run.closes_at.getTime() || now.getTime() >= run.closes_at.getTime()) return null;
  return now.getTime() >= at ? (k as 1 | 2) : null;
}
