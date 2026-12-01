import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GET, POST, OPTIONS } from '@/app/api/upload/route';
import { GET as getRun } from '@/app/api/runs/[id]/route';
import { GET as tick } from '@/app/api/tick/route';
import { freshDb } from './helpers';

const xlsx = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'valid_basic.xlsx'));
const post = (body: BodyInit, headers: Record<string, string> = {}) => POST(new Request('http://localhost/api/upload', { method: 'POST', body, headers }));
const multipart = (name: string, data: Buffer) => { const f = new FormData(); f.append(name, new Blob([new Uint8Array(data)]), 'roster.xlsx'); return f; };

beforeAll(async () => { process.env.MAIL_MODE = 'mock'; process.env.CRON_SECRET = 's3cret'; await freshDb(); });

describe('API', () => {
  it('OPTIONS and GET describe the endpoint with CORS', async () => {
    expect(OPTIONS().headers.get('access-control-allow-origin')).toBe('*');
    expect((await GET().json()).sheets.Guests.columns).toContain('guest_id');
  });
  it('accepts multipart with any field name, then serves the run', async () => {
    const r = await post(multipart('whatever', xlsx));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ ok: true, eventId: 'EV-01', guestCount: 4, invitesQueued: 4, warnings: [] });
    expect(j.statusUrl).toContain('/runs/' + j.runId);
    const run = await (await getRun(new Request('http://x'), { params: Promise.resolve({ id: j.runId }) })).json();
    expect(run.run.status).toBe('active');
    expect(run.guests).toHaveLength(4);
  });
  it('accepts a raw xlsx body', async () => {
    expect((await post(new Uint8Array(xlsx), { 'content-type': 'application/octet-stream' })).status).toBe(200);
  });
  it('bad input → 400 JSON, never 500', async () => {
    for (const r of [await post(''), await post('plain text'), await post(new FormData()), await post(multipart('f', Buffer.from('nope')))]) {
      expect(r.status).toBe(400);
      const j = await r.json();
      expect(j.ok).toBe(false);
      expect(j.errors.length).toBeGreaterThan(0);
    }
  });
  it('unknown run → 404; tick needs auth', async () => {
    expect((await getRun(new Request('http://x'), { params: Promise.resolve({ id: 'nope' }) })).status).toBe(404);
    expect((await tick(new Request('http://x/api/tick'))).status).toBe(401);
    expect((await tick(new Request('http://x/api/tick?key=s3cret'))).status).toBe(200);
    expect((await tick(new Request('http://x/api/tick', { headers: { authorization: 'Bearer s3cret' } }))).status).toBe(200);
  });
});
