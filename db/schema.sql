-- Idempotent: safe to run many times.
CREATE TABLE IF NOT EXISTS runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  event_name text NOT NULL DEFAULT '',
  venue_capacity int NOT NULL,
  host_email text NOT NULL,
  reminder_gap_min int NOT NULL,
  window_min int NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  t0 timestamptz NOT NULL,
  closes_at timestamptz NOT NULL,
  reminders_sent int NOT NULL DEFAULT 0 CHECK (reminders_sent BETWEEN 0 AND 2),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  final_report text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS runs_status_idx ON runs (status, closes_at);

CREATE TABLE IF NOT EXISTS guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  guest_id text NOT NULL,
  name text NOT NULL DEFAULT '',
  email text NOT NULL,
  vip boolean NOT NULL DEFAULT false,
  row_order int NOT NULL,
  token text NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','attending','declined','awaiting_clarification','unresolved')),
  plus_ones int NOT NULL DEFAULT 0,
  dietary jsonb NOT NULL DEFAULT '[]'::jsonb,
  do_not_email boolean NOT NULL DEFAULT false,
  bounced boolean NOT NULL DEFAULT false,
  reminders_sent int NOT NULL DEFAULT 0,
  clarification_sent boolean NOT NULL DEFAULT false,
  yes_at timestamptz,
  last_reply_at timestamptz,
  final_status text,
  final_count int
);
CREATE INDEX IF NOT EXISTS guests_run_idx ON guests (run_id, row_order);
CREATE INDEX IF NOT EXISTS guests_email_idx ON guests (lower(email));

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ord bigserial,
  run_id uuid REFERENCES runs(id) ON DELETE CASCADE,
  guest_row_id uuid REFERENCES guests(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  kind text NOT NULL,
  seq int NOT NULL DEFAULT 1,
  to_email text,
  from_email text,
  reply_to text,
  subject text,
  body text,
  message_id text,
  in_reply_to text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','ignored','processed')),
  attempts int NOT NULL DEFAULT 0,
  error text,
  send_after timestamptz,
  sent_at timestamptz,
  received_at timestamptz,
  ai_input jsonb,
  ai_output jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS messages_message_id_uq ON messages (message_id) WHERE message_id IS NOT NULL;
-- Makes double-sending impossible: one row per (run, guest|host, kind, seq).
CREATE UNIQUE INDEX IF NOT EXISTS messages_out_uq
  ON messages (run_id, (coalesce(guest_row_id::text, 'host')), kind, seq)
  WHERE direction = 'out' AND run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_run_idx ON messages (run_id, ord);
CREATE INDEX IF NOT EXISTS messages_queue_idx ON messages (direction, status, send_after);

CREATE TABLE IF NOT EXISTS inbox_state (
  mailbox text PRIMARY KEY,
  uidvalidity text,
  last_uid bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS locks (
  name text PRIMARY KEY,
  until timestamptz NOT NULL DEFAULT 'epoch'
);
INSERT INTO locks (name) VALUES ('tick'), ('status-tick') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS rejections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text,
  host_email text,
  errors jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The app connects with the owner role (bypasses RLS). Enabling RLS with no policies blocks the public anon/authenticated API.
ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE guests ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE rejections ENABLE ROW LEVEL SECURITY;
