import { isOptOut } from './replies';
import { cleanDiets } from './dietary';
import type { Classification, Diet } from './types';

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : NUM_WORDS[s.toLowerCase()] ?? null);
const N = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)';

const STRONG_NO = /\b(not (coming|attending|joining|able|going|available|making)|can'?t (make|come|attend|join|do)|cannot (make|come|attend|join)|won'?t be able|unable to|will not (come|attend|be)|wo?n'?t (come|attend|make)|decline|regret|nahi aa|nahin aa|nahi aunga|nahi aaunga|nahi aa paunga|nahi aa sakta|nahi aa sakti|not interested|have to skip|will have to miss)\b/;
const MAYBE = /\b(maybe|might|not sure|unsure|will try|try to (come|make|be)|let me check|tentative|depends|possibly|perhaps|shayad|pata nahi|can'?t confirm|cannot confirm|will confirm|i'?ll confirm|confirm (tomorrow|later)|get back to you|let you know|hopefully)\b/;
const YES = /\b(yes|yeah|yep|yup|sure|definitely|absolutely|count me in|i'?ll be there|will be there|will come|i'?ll come|i will attend|coming|attending|confirm(ed)?|haan|han|ha ji|aa raha|aa rahi|aa jaunga|aaunga|aaungi|joining|see you|looking forward|happy to come|i'?m in|ok(ay)? to come|bring(ing)?|come|both|we'?ll be \d+|we will be \d+)\b|\bme\s*\+\s*\d|^\s*\+\s*\d/;
const BARE_NO = /^\s*(no|nope|nahi|nahin|nah)\b/;

export function fallbackClassify(textIn: string): Classification {
  const text = textIn.toLowerCase().replace(/’/g, "'").replace(/\bno (problem|worries)\b/g, '').replace(/\bcan't wait\b/g, 'excited');
  const opt_out = isOptOut(text);
  const strongNo = STRONG_NO.test(text);
  const maybe = MAYBE.test(text);
  const yes = YES.test(text.replace(new RegExp(STRONG_NO.source, 'g'), ' ')) || /\bcan'?t wait\b|excited/.test(textIn.toLowerCase());
  const bareNo = BARE_NO.test(text);

  let attendance: Classification['attendance'] = 'unclear';
  if (maybe) attendance = 'maybe';
  else if ((strongNo || bareNo) && !yes) attendance = 'no';
  else if (yes && !strongNo) attendance = 'yes';
  else if (strongNo && yes) attendance = 'unclear';

  // ---- party size -------------------------------------------------------
  let plus = 0;
  let clear = true;
  let m: RegExpMatchArray | null;
  const REL = /\b(wife|husband|partner|spouse|girlfriend|boyfriend|fianc[ée]e?)\b/;
  if (REL.test(text) && (m = text.match(new RegExp(`\\b${N}\\s*(?:kids?|children|friends?|colleagues?|guests?)`)))) plus = 1 + (num(m[1]) ?? 0);
  else if ((m = text.match(/\+\s*(\d+)/))) plus = Number(m[1]);
  else if ((m = text.match(/\b(?:hum|ham)\s*(\d+)\s*log\b/))) plus = Math.max(Number(m[1]) - 1, 0);
  else if (/\bboth of us\b|\bboth\b/.test(text)) plus = 1;
  else if ((m = text.match(/\bplus\s*(\d+|one|two|three|four|five)\b/))) plus = num(m[1]) ?? 0;
  else if ((m = text.match(new RegExp(`\\b(?:me|myself|i)\\s*(?:\\+|and|&|plus)\\s*${N}\\b`)))) plus = num(m[1]) ?? 0;
  else if ((m = text.match(new RegExp(`\\b${N}\\s+of us\\b`)))) plus = Math.max((num(m[1]) ?? 1) - 1, 0);
  else if ((m = text.match(new RegExp(`\\b(?:we'?ll be|we will be|we are|we'?re|party of|group of|total)\\s*${N}\\b`)))) plus = Math.max((num(m[1]) ?? 1) - 1, 0);
  else if ((m = text.match(new RegExp(`\\b(?:bring(?:ing)?|with|along with|taking)\\s*${N}\\s*(?:guests?|people|persons?|friends?|colleagues?|kids?|children|others|more)`)))) plus = num(m[1]) ?? 0;
  else if (/\bparents\b/.test(text)) plus = 2;
  else if (/\b(wife|husband|partner|spouse|girlfriend|boyfriend|fianc[ée]e?|friend|colleague|son|daughter|mother|father|mom|dad|brother|sister)\b/.test(text) && !/\b(friends|colleagues)\b/.test(text)) plus = 1;
  else if (/\b(family|kids|children|friends|colleagues|team|group|few|some)\b/.test(text) && attendance === 'yes' && !/\b(alone|solo|just me|only me|by myself)\b/.test(text)) clear = false;
  if (!Number.isFinite(plus) || plus > 10) { plus = 0; clear = false; }

  // ---- dietary ----------------------------------------------------------
  const labels: [RegExp, string][] = [
    [/\b(vegetarian|veg|pure veg|veggie)\b/, 'vegetarian'], [/\bvegan\b/, 'vegan'], [/\bjain\b/, 'jain'],
    [/\begg(e|gie)?tarian\b/, 'eggetarian'], [/\bgluten\b/, 'gluten-free'], [/\b(dairy|lactose)\b/, 'dairy-free'],
    [/\b(nut allerg\w*|allergic to (peanuts?|nuts?)|nut[- ]free|peanut allerg\w*)\b/, 'nut allergy'], [/\bhalal\b/, 'halal'],
    [/\b(no (seafood|fish|shellfish)|seafood allerg\w*)\b/, 'no seafood'],
  ];
  const party = 1 + plus;
  const everyone = /\b(both|all of us|we are all|we're all|we all|everyone|all)\b/.test(text);
  const dietary: Diet[] = [];
  for (const [re, label] of labels) if (re.test(text)) {
    if (label === 'vegetarian' && /\bnon[- ]?veg/.test(text) && !/\b(vegetarian|pure veg)\b/.test(text)) continue;
    dietary.push({ requirement: label, count: everyone ? party : 1 });
  }

  return {
    attendance, plus_ones: plus, plus_ones_clear: clear, dietary: cleanDiets(dietary), opt_out,
    confidence: attendance === 'unclear' ? 0.3 : 0.7, reason: 'keyword fallback',
  };
}
