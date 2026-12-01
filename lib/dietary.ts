import type { Diet } from './types';

export const DIET_ORDER = ['vegetarian', 'vegan', 'jain', 'eggetarian', 'gluten-free', 'dairy-free', 'nut allergy', 'halal', 'no seafood'];

const SYNONYMS: [RegExp, string][] = [
  [/^(veg|vegetarian|pure veg|pure vegetarian|veggie|veg only)$/, 'vegetarian'],
  [/^(vegan|plant[- ]based)$/, 'vegan'],
  [/^jain/, 'jain'],
  [/^(eggetarian|egg(gie)?tarian|veg \+ egg|veg with egg)$/, 'eggetarian'],
  [/gluten/, 'gluten-free'],
  [/(dairy|lactose)/, 'dairy-free'],
  [/(nut|peanut)/, 'nut allergy'],
  [/halal/, 'halal'],
  [/(seafood|shellfish|fish|prawn)/, 'no seafood'],
];

/** Normalise a free-form dietary label to the short vocabulary; unknown labels stay short lowercase phrases. */
export function normalizeDiet(label: string): string {
  const l = label.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!l) return '';
  for (const [re, out] of SYNONYMS) if (re.test(l)) return out;
  return l.slice(0, 40);
}

/** Clean a dietary list: normalise labels, integer counts 1..11, merge duplicates. */
export function cleanDiets(list: { requirement: string; count: number }[] | undefined): Diet[] {
  const m = new Map<string, number>();
  for (const d of list ?? []) {
    const r = normalizeDiet(String(d.requirement ?? ''));
    const c = Number.isInteger(d.count) && d.count >= 1 ? Math.min(d.count, 11) : 1;
    if (r) m.set(r, Math.max(m.get(r) ?? 0, c));
  }
  return [...m].map(([requirement, count]) => ({ requirement, count }));
}

export function dietSort(a: string, b: string): number {
  const ia = DIET_ORDER.indexOf(a), ib = DIET_ORDER.indexOf(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a.localeCompare(b);
}
