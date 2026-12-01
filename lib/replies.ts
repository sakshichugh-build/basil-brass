// Deterministic handling of inbound mail: quote stripping, auto-reply / bounce detection, opt-out.

export const OPT_OUT_RE =
  /\bunsubscribe\b|\bstop\b|\bremove me\b|\btake me off\b|\bleave me alone\b|\b(?:don'?t|do not|dont|never) (?:email|contact|message|write to|mail) me\b|\bno more (?:emails?|mails?)\b/i;

export const isOptOut = (t: string) => OPT_OUT_RE.test(t);

/** Strip quoted text and signatures. If nothing remains, fall back to the first 500 chars of the raw text. */
export function stripQuoted(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const t = l.trim();
    if (/^on .{0,300}wrote:?\s*$/i.test(t) || (/^on .{5,}/i.test(t) && /wrote:?\s*$/i.test(lines.slice(i, i + 3).join(' ').trim()))) break;
    if (/^-{2,}\s*original message\s*-{2,}$/i.test(t) || /^_{5,}$/.test(t)) break;
    if (/^from:\s.+/i.test(t) && lines.slice(i + 1, i + 5).some((x) => /^(sent|date|to|subject):/i.test(x.trim()))) break;
    if (/^-- ?$/.test(l) || /^--\s*$/.test(t)) break;
    if (/^sent from my /i.test(t) || /^get outlook for /i.test(t)) break;
    if (t.startsWith('>')) continue;
    kept.push(l);
  }
  const text = kept.join('\n').trim();
  return text || raw.trim().slice(0, 500);
}

export interface InboundHeaders { get(name: string): string | undefined }

export function isAutoReply(h: InboundHeaders, subject: string, from: string): boolean {
  const auto = (h.get('auto-submitted') ?? '').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (h.get('x-autoreply') || h.get('x-autorespond')) return true;
  if (/auto_?reply|bulk|junk|list/i.test(h.get('precedence') ?? '')) return true;
  if (/^(auto(matic)?[ -]?reply|automatic reply|out of office|autoreply)\b|out of office|automatic reply/i.test(subject.trim())) return true;
  if (/no-?reply@/i.test(from)) return true;
  return false;
}

export function isBounce(from: string, subject: string, h: InboundHeaders): boolean {
  if (/mailer-daemon|postmaster/i.test(from)) return true;
  if (/^multipart\/report/i.test(h.get('content-type') ?? '') && /delivery-status/i.test(h.get('content-type') ?? '')) return true;
  return /^(undeliver|delivery status notification|mail delivery (failed|subsystem)|returned mail|failure notice)/i.test(subject.trim());
}

export const emailOf = (s: string): string => {
  const m = s.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return (m ? m[0] : s).toLowerCase();
};

/** Tokens from plus-addressed recipients: "basil+ab12cd34@gmail.com" → "ab12cd34". */
export function tokensIn(addresses: string[]): string[] {
  const out: string[] = [];
  for (const a of addresses) for (const m of a.matchAll(/\+([a-z0-9]{8})@/gi)) out.push(m[1].toLowerCase());
  return out;
}

export function failedRecipients(text: string, own: string[]): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) found.add(m[0].toLowerCase());
  return [...found].filter((e) => !/mailer-daemon|postmaster/.test(e) && !own.some((o) => e === o.toLowerCase()) && !/\+[a-z0-9]{8}@/.test(e));
}
