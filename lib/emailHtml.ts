// HTML twin of the plain-text guest emails. The text part is unchanged; this only dresses it.
// Host mails that a script reads (started, rejected, escalation, final headcount) stay plain text on purpose.

const TITLES: Record<string, string> = {
  invite: "You're invited",
  reminder: 'A gentle reminder',
  clarification: 'One quick question',
  waitlist: "You're on the waitlist",
  confirmation: "You're confirmed",
};

export const hasHtml = (kind: string) => kind in TITLES;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SERIF = "'Cormorant Garamond',Georgia,'Times New Roman',serif";
const SANS = "'Hanken Grotesk',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

export function renderHtml(kind: string, text: string): string {
  const blocks = text.trim().split(/\n{2,}/);
  const out: string[] = [];
  blocks.forEach((b, i) => {
    const lines = b.split('\n');
    const last = i === blocks.length - 1;
    const first = lines.findIndex((l) => /^\d+\.\s/.test(l.trim()));
    if (first >= 0 && lines.slice(first).every((l) => /^\d+\.\s/.test(l.trim()))) {
      if (first > 0) out.push(`<p style="margin:0 0 10px;font-size:16px;line-height:1.65;color:#2a1f17">${esc(lines.slice(0, first).join(' '))}</p>`);
      out.push(`<ol style="margin:0 0 22px;padding-left:22px;color:#2a1f17;font-size:16px;line-height:1.65">${lines.slice(first).map((l) => `<li style="margin:0 0 6px">${esc(l.replace(/^\s*\d+\.\s*/, ''))}</li>`).join('')}</ol>`);
    } else if (/You wrote:\s*$/.test(lines[0])) {
      const [intro, ...q] = lines;
      out.push(`<p style="margin:0 0 10px;font-size:16px;line-height:1.65;color:#2a1f17">${esc(intro)}</p><p style="margin:0 0 22px;padding:12px 16px;background:#e7dbc2;color:#3a2a1c;font-size:16px;line-height:1.6;font-style:italic">${esc(q.join('\n')).replace(/\n/g, '<br>')}</p>`);
    } else if (/^Reply STOP/.test(b)) {
      out.push(`<p style="margin:26px 0 0;font-size:13px;line-height:1.6;color:#7a6a58">${esc(lines[0])}</p>`);
    } else if (last && /^Basil & Brass Events$/.test(b.trim())) {
      out.push(`<p style="margin:26px 0 0;font-family:${SERIF};font-size:20px;color:#a9612f">Basil &amp; Brass Events</p>`);
    } else if (i === 0 && /^Hi /.test(b)) {
      out.push(`<p style="margin:0 0 18px;font-size:17px;line-height:1.65;color:#2a1f17">${esc(b)}</p>`);
    } else {
      out.push(`<p style="margin:0 0 18px;font-size:16px;line-height:1.65;color:#2a1f17">${esc(b).replace(/\n/g, '<br>')}</p>`);
    }
  });
  const body = out.join('');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#0f0c0a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f0c0a"><tr><td align="center" style="padding:36px 16px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%">
<tr><td style="padding:0 4px 18px;font-family:${SERIF};font-size:22px;color:#d48a4f;letter-spacing:.02em">Basil &amp; Brass</td></tr>
<tr><td style="background:#f1e7d3;padding:0"><div style="height:6px;background:#d48a4f;font-size:0;line-height:0">&nbsp;</div>
<div style="padding:34px 34px 38px;font-family:${SANS}">
<h1 style="margin:0 0 22px;font-family:${SERIF};font-weight:500;font-size:38px;line-height:1.1;color:#1a120c">${esc(TITLES[kind] ?? '')}</h1>
${body}
</div></td></tr></table></td></tr></table></body></html>`;
}
