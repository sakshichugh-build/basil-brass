// Applies db/schema.sql (idempotent). Run: npm run db:migrate   (reads DATABASE_URL from .env.local / .env / environment)
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

for (const f of ['.env.local', '.env']) { try { process.loadEnvFile(path.resolve(__dirname, '..', f)); } catch { /* optional */ } }
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
const sql = postgres(url, { prepare: false, max: 1 });
sql.unsafe(fs.readFileSync(path.resolve(__dirname, '..', 'db', 'schema.sql'), 'utf8'))
  .then(() => { console.log('schema applied'); return sql.end(); })
  .catch((e) => { console.error('migration failed:', e.message); process.exit(1); });
