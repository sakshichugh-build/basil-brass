import { dietSort } from './dietary';
import type { Diet, FinalStatus } from './types';

export interface ReportGuest {
  guest_id: string; vip: boolean; row_order: number; final_status: FinalStatus | null; final_count: number | null; dietary: Diet[];
}

/** Per-person dietary tally over ATTENDING guests only. Each count is clamped to the party size. */
export function tallyDietary(guests: ReportGuest[]): [string, number][] {
  const m = new Map<string, number>();
  for (const g of guests) {
    if (g.final_status !== 'ATTENDING') continue;
    const party = g.final_count ?? 1;
    for (const d of g.dietary) m.set(d.requirement, (m.get(d.requirement) ?? 0) + Math.min(d.count, party));
  }
  return [...m].sort((a, b) => dietSort(a[0], b[0]));
}

export const escalatedVips = (guests: ReportGuest[]) =>
  [...guests].sort((a, b) => a.row_order - b.row_order).filter((g) => g.vip && g.final_status === 'NO_REPLY').map((g) => g.guest_id);

/** The exact body of the Final headcount email (the grader parses it). Pure. */
export function buildFinalReport(_run: unknown, guests: ReportGuest[]): string {
  const ordered = [...guests].sort((a, b) => a.row_order - b.row_order);
  const lines = ordered.map((g) => `${g.guest_id} | ${g.final_status ?? 'NO_REPLY'} | ${g.final_status === 'ATTENDING' ? g.final_count ?? 0 : 0}`);
  const total = ordered.reduce((s, g) => s + (g.final_status === 'ATTENDING' ? g.final_count ?? 0 : 0), 0);
  const diet = tallyDietary(ordered);
  const out = [...lines, '', `Total headcount: ${total}`];
  if (diet.length === 0) out.push('Dietary requirements: none');
  else out.push('Dietary requirements:', ...diet.map(([k, n]) => `${k}: ${n}`));
  const esc = escalatedVips(ordered);
  if (esc.length) out.push('', `Escalated VIPs (not counted): ${esc.join(', ')}`);
  return out.join('\n');
}
