# ringback

Every missed call texts itself back. ringback is a small open-source service for local businesses — clinics, medspas, cleaners — that hangs behind a Twilio number: a customer calls, nobody picks up, and the caller instantly gets an SMS with the business's booking link. Outside opening hours the message switches to "We're closed" plus the weekly hours, so people can book anytime instead of calling back into a void.

## Why

A missed call is lost revenue. A clinic that misses twenty calls a week is not just missing twenty conversations; it is handing those patients to the next business on Google. Most callers will not dial again — they call the next search result. But they will read a text that arrives within seconds of hanging up, and they will tap a booking link in it. ringback automates exactly that moment: no app for staff to learn, no dashboard to check, no per-seat pricing. One webhook, one environment file, one table of businesses.

## How it works

1. A customer calls the business's Twilio number. Nobody answers, so Twilio fires a status callback to `POST /api/twilio/voice`.
2. ringback validates the `X-Twilio-Signature` header, looks up which business owns the "To" number, and checks the business's opening hours in its own timezone (overnight windows and DST included).
3. The caller immediately gets the right text — the missed-call message in hours, the closed message after hours — and any reply containing "book", "appointment" or "schedule" (handled by `POST /api/twilio/sms`) gets the booking link again.

Everything is recorded as events (`call_missed`, `sms_sent`, `sms_inbound`, `error`), and `/stats` shows the numbers.

## Twilio setup

1. Buy a number in the Twilio console (Voice + SMS capability).
2. Under the number's voice configuration, set the **status callback** (or add `<Dial statusCallback="...">` in your TwiML) to `https://your-domain/api/twilio/voice`. ringback reacts to `no-answer`, `busy`, `failed` and `voicemail`.
3. Under the number's messaging configuration, set the **"A message comes in"** webhook to `https://your-domain/api/twilio/sms` (HTTP POST).
4. Repeat per business: each business is keyed by its own Twilio "To" number, so one deployment serves many businesses.

## Environment

Copy `.env.example` to `.env`:

| Variable | Required | What it does |
| --- | --- | --- |
| `TWILIO_ACCOUNT_SID` | For live mode | Twilio account SID used for the REST API and auth |
| `TWILIO_AUTH_TOKEN` | For live mode | Auth token; also the HMAC key for validating webhook signatures |
| `TWILIO_FROM_NUMBER` | For live mode | E.164 number outbound texts are sent from |
| `DEFAULT_BOOKING_URL` | Optional | Booking link used when a business has no `booking_url` (default `https://example.com/book`) |
| `TURSO_DATABASE_URL` | For Turso | e.g. `libsql://your-db.turso.io` |
| `TURSO_AUTH_TOKEN` | For Turso | Bearer token for the Turso HTTP v2 pipeline API |

Modes: if **all three** Twilio variables are set, SMS goes out through the Twilio REST API (`POST https://api.twilio.com/2010-04-01/Accounts/{SID}/Messages.json`, basic auth, form-encoded — no SDK). If any is missing, ringback runs in **mock mode**. If both Turso variables are set, data goes to Turso; otherwise it falls back to a local JSONL file (`DEV_STORE_PATH`, default `data/ringback.jsonl`) and the UI shows a banner saying so.

Webhook signature checks fail closed: with no `TWILIO_AUTH_TOKEN`, `/api/twilio/*` returns 503 unless `TWILIO_WEBHOOK_MOCK=1` is set explicitly (local development only).

## Mock-mode demo (no secrets)

With no Twilio credentials at all, the whole flow works end-to-end. Start it (`npm run build && npm start` or `npm run dev`), then:

```bash
# Register a business
curl -X POST http://localhost:3000/api/businesses \
  -H 'Content-Type: application/json' \
  -d '{"name":"Glow Clinic","phone_to":"+15557654321","booking_url":"https://glow.example/book","timezone":"Asia/Karachi","hours_json":{"mon":{"open":"09:00","close":"17:00"},"tue":{"open":"09:00","close":"17:00"},"wed":{"open":"09:00","close":"17:00"},"thu":{"open":"09:00","close":"17:00"},"fri":{"open":"09:00","close":"17:00"}}}'

# Simulate a missed call (mock mode skips signature validation)
curl -X POST http://localhost:3000/api/twilio/voice \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'CallSid=CA-demo1&From=%2B15550001111&To=%2B15557654321&CallStatus=no-answer'

# Simulate the customer texting BOOK
curl -X POST http://localhost:3000/api/twilio/sms \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'SmsSid=SM-demo1&From=%2B15550001111&To=%2B15557654321&Body=BOOK'

# Watch the numbers
curl http://localhost:3000/api/stats
```

Every "sent" SMS is recorded with `via: "mock"`, so you can see the exact message bodies in `/stats` before wiring real Twilio credentials.

## Deploying to Vercel

- Push the repo, import it into Vercel, add the environment variables above in project settings.
- Set your Twilio voice status callback to `https://your-app.vercel.app/api/twilio/voice` and the inbound SMS webhook to `https://your-app.vercel.app/api/twilio/sms`.
- Create a free Turso database (`turso db create`), set `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`, and deploy. Tables are created automatically (idempotent `CREATE TABLE IF NOT EXISTS` on first request; the schema lives in `src/lib/turso.ts`).
- On Vercel, Twilio's request arrives through a proxy; ringback rebuilds the signed URL from `x-forwarded-proto` / `x-forwarded-host` headers, which matches what Twilio signed. If signature validation still fails, make sure the webhook URL you configured in Twilio is byte-identical to the public URL.
- The JSONL fallback store is dev-only: an ephemeral serverless filesystem would silently lose data, so configure Turso in production.

## Development

```bash
npm install
npm test        # vitest
npx tsc --noEmit
npm run build
```

TypeScript is strict (`noUncheckedIndexedAccess` on) with zero `any`. Twilio is called with plain `fetch`; Turso speaks raw HTTP v2 pipeline. Hours and DST logic use only `Intl.DateTimeFormat`.

## Limitations / roadmap

- **No auth on `/api/businesses`** — deliberately unauthenticated in v0.1 for fast wiring; anyone who can reach the deployment can list or create businesses. First roadmap item: an operator token or basic auth.
- **No retry queue** — if the Twilio API is down at the moment of the missed call, the text is not retried; the error is logged as an `error` event only.
- **No STOP/HELP handling** — inbound STOP is treated as a normal reply. Compliance requires keyword handling and suppression before real production use.
- **No deposit/payment links** — "deposit links" (take a booking deposit over SMS) are on the roadmap.
- **One message per missed call** — dedupe is by `CallSid`; a customer who calls five times gets five texts. Rate limiting per caller is future work.
- **JSONL fallback is dev-only** — no locking, no compaction; fine for local development, not for concurrent production traffic.

## License

MIT — see [LICENSE.md](LICENSE.md).
