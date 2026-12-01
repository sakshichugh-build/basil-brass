import { describe, it, expect } from 'vitest';
import { hasHtml, renderHtml } from '@/lib/emailHtml';
import { invite, clarification, confirmation } from '@/lib/emails';

const run: any = { event_id: 'EV-1', event_name: 'Dinner <&>', closes_at: new Date('2026-12-01T12:00:00Z') };
const guest: any = { name: 'Neha "N" <x>', guest_id: 'G1' };

describe('guest email HTML', () => {
  it('only guest-facing kinds get HTML; host and graded mails stay plain', () => {
    for (const k of ['invite', 'reminder', 'clarification', 'waitlist', 'confirmation']) expect(hasHtml(k)).toBe(true);
    for (const k of ['final', 'escalation', 'rejected', 'host_started']) expect(hasHtml(k)).toBe(false);
  });
  it('escapes user text and keeps every line of the plain body', () => {
    const m = invite(run, guest);
    const h = renderHtml('invite', m.body);
    expect(h).toContain('Dinner &lt;&amp;&gt;');
    expect(h).toContain('Neha &quot;N&quot; &lt;x&gt;');
    expect(h).not.toContain('<x>');
    expect(h).toContain('<ol');
    expect(h).toContain("You&#39;re invited".replace('&#39;', "'"));
    expect(h).toContain('Reply STOP');
  });
  it('quotes the guest in a clarification and renders confirmation', () => {
    expect(renderHtml('clarification', clarification(run, guest, 'maybe <b>').body)).toContain('maybe &lt;b&gt;');
    expect(renderHtml('confirmation', confirmation(run, guest, 3).body)).toContain('party of 3');
  });
});
