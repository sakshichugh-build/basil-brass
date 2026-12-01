import type { FinalStatus, GuestState } from './types';

export interface AllocGuest {
  id: string; vip: boolean; row_order: number; state: GuestState; plus_ones: number; yes_at: Date | null;
}
export interface Allocation { id: string; status: FinalStatus; count: number }

/**
 * Seat allocation at window close. Deterministic, never over capacity.
 * Candidates = state 'attending' (a clear yes with known party size). VIPs first, then earliest yes, then roster order.
 * A party that does not fit is WAITLISTED whole; later (smaller) parties are still checked.
 */
export function allocate(capacity: number, guests: AllocGuest[]): Allocation[] {
  const result = new Map<string, Allocation>();
  for (const g of guests) {
    // pending → never replied; everything else that is not a seat candidate → declined (incl. unresolved / awaiting clarification)
    const status: FinalStatus = g.state === 'pending' ? 'NO_REPLY' : 'DECLINED';
    result.set(g.id, { id: g.id, status, count: 0 });
  }
  const candidates = guests
    .filter((g) => g.state === 'attending')
    .sort((a, b) =>
      Number(b.vip) - Number(a.vip) ||
      (a.yes_at?.getTime() ?? Infinity) - (b.yes_at?.getTime() ?? Infinity) ||
      a.row_order - b.row_order);
  let remaining = capacity;
  for (const g of candidates) {
    const party = 1 + g.plus_ones;
    if (party <= remaining) {
      remaining -= party;
      result.set(g.id, { id: g.id, status: 'ATTENDING', count: party });
    } else result.set(g.id, { id: g.id, status: 'WAITLISTED', count: 0 });
  }
  return guests.map((g) => result.get(g.id)!);
}
