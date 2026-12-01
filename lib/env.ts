import { z } from 'zod';

const bool = (d: boolean) => z.string().optional().transform((v) => (v === undefined || v === '' ? d : !/^(false|0|no)$/i.test(v)));
const blank = z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined));

const schema = z
  .object({
    DATABASE_URL: blank,
    GMAIL_USER: blank,
    GMAIL_APP_PASSWORD: blank,
    GEMINI_API_KEY: blank,
    GEMINI_MODEL: blank.transform((v) => v ?? 'gemini-3.8-flash'),
    QSTASH_TOKEN: blank,
    QSTASH_CURRENT_SIGNING_KEY: blank,
    QSTASH_NEXT_SIGNING_KEY: blank,
    APP_BASE_URL: blank,
    CRON_SECRET: blank,
    ADMIN_KEY: blank,
    MAIL_MODE: z.enum(['live', 'mock']).default('live'),
    SEND_CONFIRMATIONS: bool(true),
  })
  .superRefine((e, ctx) => {
    if (e.MAIL_MODE === 'live') {
      for (const k of ['GMAIL_USER', 'GMAIL_APP_PASSWORD'] as const)
        if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: `${k} is required when MAIL_MODE=live (set MAIL_MODE=mock to run without Gmail)` });
    }
  });

export type Env = z.infer<typeof schema>;

export function env(): Env {
  const r = schema.safeParse(process.env);
  if (!r.success) {
    throw new Error('Bad environment: ' + r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  return r.data;
}

/** Email domain used for generated Message-IDs. */
export function mailDomain(): string {
  const u = env().GMAIL_USER;
  return u?.split('@')[1] ?? 'basilbrass.local';
}
