import nodemailer, { type Transporter } from 'nodemailer';
import { env } from './env';
import { hasHtml, renderHtml } from './emailHtml';

export interface OutMail {
  to: string; subject: string; text: string; messageId: string; replyTo?: string | null; kind?: string;
}

let transport: Transporter | null = null;
function getTransport(): Transporter {
  if (transport) return transport;
  const e = env();
  transport = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true, pool: true, maxConnections: 2,
    auth: { user: e.GMAIL_USER, pass: e.GMAIL_APP_PASSWORD },
    connectionTimeout: 15000, socketTimeout: 20000,
  });
  return transport;
}

export const fromAddress = () => `"Basil & Brass Events" <${env().GMAIL_USER ?? 'rsvp@basilbrass.local'}>`;

/** Send one plain-text email. In MAIL_MODE=mock nothing leaves the process (the row in `messages` is the record). */
export async function sendMail(m: OutMail): Promise<void> {
  if (env().MAIL_MODE === 'mock') return;
  await getTransport().sendMail({
    from: fromAddress(), to: m.to, subject: m.subject, text: m.text, messageId: m.messageId,
    ...(m.kind && hasHtml(m.kind) ? { html: renderHtml(m.kind, m.text) } : {}),
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
  });
}
