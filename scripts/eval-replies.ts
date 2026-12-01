// Runs tests/replies.json against the real Gemini model and prints accuracy. Needs GEMINI_API_KEY. Run: npm run eval:replies
import fs from 'node:fs';
import path from 'node:path';

for (const f of ['.env.local', '.env']) { try { process.loadEnvFile(path.resolve(__dirname, '..', f)); } catch { /* optional */ } }
process.env.MAIL_MODE ??= 'mock';

(async () => {
  const { classifyWithGemini } = await import('../lib/ai');
  const { fallbackClassify } = await import('../lib/fallbackClassifier');
  type Case = { reply: string; attendance: string; plus_ones?: number; plus_ones_clear?: boolean; opt_out?: boolean; dietary?: Record<string, number> };
  const cases: Case[] = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'tests', 'replies.json'), 'utf8'));
  const score = (c: Case, r: any) => {
    const ok = {
      attendance: r.attendance === c.attendance,
      plus: c.plus_ones === undefined || (c.plus_ones_clear === false ? r.plus_ones_clear === false : r.plus_ones_clear && r.plus_ones === c.plus_ones),
      opt: c.opt_out === undefined || r.opt_out === c.opt_out,
      diet: !c.dietary || JSON.stringify(Object.fromEntries(r.dietary.map((d: any) => [d.requirement, d.count])).constructor === Object ? sortObj(Object.fromEntries(r.dietary.map((d: any) => [d.requirement, d.count]))) : {}) === JSON.stringify(sortObj(c.dietary)),
    };
    return ok;
  };
  const sortObj = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).sort());
  const tot = { ai: { attendance: 0, plus: 0, opt: 0, diet: 0, all: 0 }, fb: { attendance: 0, plus: 0, opt: 0, diet: 0, all: 0 } };
  for (const c of cases) {
    let ai: any = null;
    try { ai = (await classifyWithGemini({ eventName: 'Annual Client Dinner', guestName: 'Guest', isClarificationReply: false, earlierReplies: [], reply: c.reply })).result; }
    catch (e: any) { console.log('AI error:', e.message); }
    const fb = fallbackClassify(c.reply);
    for (const [k, r] of [['ai', ai], ['fb', fb]] as const) {
      if (!r) continue;
      const s = score(c, r);
      for (const f of ['attendance', 'plus', 'opt', 'diet'] as const) tot[k][f] += s[f] ? 1 : 0;
      tot[k].all += Object.values(s).every(Boolean) ? 1 : 0;
      if (k === 'ai' && !Object.values(s).every(Boolean)) console.log('MISS:', JSON.stringify(c.reply), '→', r.attendance, r.plus_ones, r.plus_ones_clear, JSON.stringify(r.dietary), 'opt', r.opt_out);
    }
  }
  const n = cases.length;
  const pct = (x: number) => `${((100 * x) / n).toFixed(0)}%`;
  for (const k of ['ai', 'fb'] as const)
    console.log(`${k === 'ai' ? 'Gemini  ' : 'Fallback'}  attendance ${pct(tot[k].attendance)} · party size ${pct(tot[k].plus)} · opt-out ${pct(tot[k].opt)} · dietary ${pct(tot[k].diet)} · all-correct ${pct(tot[k].all)}  (n=${n})`);
})();
