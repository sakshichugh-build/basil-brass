# Basil & Brass — RSVP Headcount Agent

Upload one Excel roster per event. The app emails guests, reads their replies, chases the silent ones, seats people by rules, and emails the host one `[EV-01] Final headcount`. It never contacts the caterer.

**Live app:** https://basil-brass-seven.vercel.app · Template: `/BasilBrass_Input_Template.xlsx`

![Component map](component_map.png)

## How it works (the 17 steps on the map)
1. Host uploads `.xlsx` (web page or `POST /api/upload`) → 2. sheets parsed → 3. validated, **all-or-nothing** (any error ⇒ rejection email to host, nothing to guests) → 4. run + guests saved, invites queued (outbox) → 5. invites sent → 6. tick every minute (`/api/tick`) → 7. guests reply in their own words → 8. IMAP fetch, matched to a guest (plus-token in Reply-To → In-Reply-To/References → sender + `[event_id]`) → 9. pre-check (strip quotes/signature, drop auto-replies/bounces/host, STOP regex) → 10. context built → 11. Gemini classifies → 12. output validated by code (zod, plus-ones 0–10, confidence ≥ 0.6, keyword fallback) → 13. rules applied (record, one clarification, reminders) → 14. reminders/clarification sent → 15. at close: seats allocated, dietary tallied → 16. waitlist/confirmation notices, VIP escalations, final email → 17. host reviews and forwards to the caterer.

**AI only reads replies.** Every rule (limits, allocation, report) is deterministic code in `lib/`.

## Setup
1. **Supabase**: create a project, copy the *transaction pooler* connection string → `DATABASE_URL`. Run `npm run db:migrate`.
2. **Gmail**: dedicated account, turn on 2-Step Verification, create an App Password → `GMAIL_USER`, `GMAIL_APP_PASSWORD`. IMAP must be enabled (Gmail settings → Forwarding and POP/IMAP).
3. **Gemini**: key from Google AI Studio → `GEMINI_API_KEY` (optional; without it the keyword fallback is used).
4. **Upstash QStash** (Vercel Marketplace or console) → `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`.
5. **Vercel**: import the public GitHub repo (Git integration), set the env vars below, set `APP_BASE_URL` to the production URL, **turn Deployment Protection / Vercel Authentication off** for production.
6. **Backup scheduler**: `vercel.json` has a daily cron (sends `Authorization: Bearer $CRON_SECRET` automatically). Also add a free [cron-job.org](https://cron-job.org) job: `GET https://<app>/api/tick?key=<CRON_SECRET>` every minute.

### Env vars
`DATABASE_URL`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.8-flash`), `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, `APP_BASE_URL`, `CRON_SECRET`, `ADMIN_KEY`, `MAIL_MODE` (`live`|`mock`), `SEND_CONFIRMATIONS` (default true). See `.env.example`.

## Run & test
```bash
npm install
npm test               # no network or secrets (uses in-process Postgres + mock mail + fake clock)
npm run fixtures       # regenerate fixtures/*.xlsx and the template
npm run eval:replies   # real Gemini accuracy on tests/replies.json (needs GEMINI_API_KEY)
npm run dev
```
Demo/admin controls on a run page: `/runs/<id>?admin=<ADMIN_KEY>` (simulate a reply, run tick, close now).

## API
- `POST /api/upload` — multipart (any file field) or raw xlsx body. `200 {ok,runId,eventId,guestCount,invitesQueued,windowClosesAt,statusUrl,warnings}` · `400 {ok:false,eventId,errors:[{sheet,row,field,message}],hostNotified}`. CORS enabled. `GET` describes the format.
- `GET /api/runs/:id`, `GET /api/health`, `GET|POST /api/tick` (QStash signature, `Bearer CRON_SECRET`, or `?key=`).

## Rules (enforced in code)
- Per guest: 1 invite, ≤ 2 reminders (only to guests with no reply, at T0+gap and T0+2·gap, only before close), ≤ 1 clarification.
- Declined or opted-out guests are never emailed again. After close only waitlist/confirmation notices go out.
- Unclear after the one clarification (or no answer) → `DECLINED | 0`.
- Seats at close: VIPs first, then earliest "yes" reply time, then roster order; a party that doesn't fit is waitlisted whole and later parties are still checked.
- Silent VIPs get one `ESCALATION [Gxxx]` email to the host, sent before `Final headcount`.
- Every subject starts with `[<event_id>] `. Each upload is its own run (UUID); nothing is keyed on event_id alone.

## Assumptions
- Unclear-after-clarification, or no answer → `DECLINED | 0`. Opt-out without a clear yes → `DECLINED | 0`; opt-out with a yes → counted, never emailed.
- Parties are seated whole or waitlisted whole.
- Queue position = received time of the reply that made the guest a "yes"; a later clear answer replaces an earlier one; an unclear reply after a clear one is ignored.
- Bounced or never-replied guests → `NO_REPLY | 0`; bounced guests get no reminders. Only VIPs trigger an escalation.
- Dietary counts are per person, attending parties only.
- Waitlisted guests are told at close, not earlier.
- T0 = upload time (invites go out within seconds). All headers of both sheets are required; blank *values* of `name` / `event_name` are warnings.
- Vercel limits request bodies to 4.5 MB, so effective upload size on Vercel is below the 5 MB the app allows.
