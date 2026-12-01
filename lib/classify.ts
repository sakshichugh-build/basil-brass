import { AiUnavailable, classifyWithGemini, type AiContext } from './ai';
import { env } from './env';
import { fallbackClassify } from './fallbackClassifier';
import { isOptOut } from './replies';
import type { Classification } from './types';

export interface ClassifyOutcome { result: Classification; source: 'gemini' | 'fallback'; input?: unknown; output?: unknown }

/**
 * Gemini first; keyword fallback when there is no key, when forced (close is near / too many failures).
 * Throws AiUnavailable when Gemini failed and the caller should retry on the next tick.
 */
export async function classifyReply(ctx: AiContext, opts: { forceFallback?: boolean } = {}): Promise<ClassifyOutcome> {
  if (opts.forceFallback || !env().GEMINI_API_KEY) {
    const r = fallbackClassify(ctx.reply);
    r.opt_out = r.opt_out || isOptOut(ctx.reply);
    return { result: r, source: 'fallback', input: { reply: ctx.reply }, output: r };
  }
  const g = await classifyWithGemini(ctx); // may throw AiUnavailable
  return { result: g.result, source: 'gemini', input: g.input, output: g.output };
}
export { AiUnavailable };
