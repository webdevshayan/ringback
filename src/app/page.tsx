import { getConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const config = getConfig();

  return (
    <>
      <h1>ringback</h1>
      <p>
        Every missed call texts itself back. ringback sits behind your Twilio number: when
        a customer calls and nobody picks up, Twilio tells ringback, and ringback instantly
        texts the caller with your booking link. Inside business hours the caller hears
        &ldquo;Sorry we missed your call&rdquo;; outside hours they get your opening times
        and can book anytime. No app, no portal, no per-seat pricing — one webhook and one
        environment file.
      </p>

      <div className="banner">
        {config.smsMode === "mock"
          ? "Mock mode is active: no Twilio credentials are configured, so every outbound SMS is recorded with via=mock instead of being sent. The full flow works end-to-end with zero secrets."
          : "Live mode: outbound SMS is sent through the Twilio REST API."}
        {config.storeMode === "jsonl"
          ? " Storage is on the local JSONL fallback store (no Turso configured) — fine for development, not for production."
          : " Storage: Turso."}
      </div>

      <h2>How it works</h2>
      <ol>
        <li>
          A customer calls your Twilio number. Nobody picks up, so Twilio fires a status
          webhook to <code>/api/twilio/voice</code>.
        </li>
        <li>
          ringback validates the request signature, looks up which business owns the
          &ldquo;To&rdquo; number, and checks the business&apos;s opening hours in its own
          timezone.
        </li>
        <li>
          The caller immediately gets an SMS — the missed-call text with your booking link,
          or the after-hours text with your opening times — and replies to it. Texting
          &ldquo;BOOK&rdquo; sends the booking link again via <code>/api/twilio/sms</code>.
        </li>
      </ol>

      <h2>Environment setup</h2>
      <p>
        Copy <code>.env.example</code> to <code>.env</code> and fill in what you have. All
        variables are optional in dev: with no Twilio credentials ringback runs in mock
        mode, and with no Turso credentials it falls back to a local JSONL file store
        (<code>data/ringback.jsonl</code>, shown by the banner above).
      </p>
      <pre>
        <code>{`TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your-auth-token
TWILIO_FROM_NUMBER=+15551230000
DEFAULT_BOOKING_URL=https://calendly.com/your-link
TURSO_DATABASE_URL=libsql://your-db.turso.io
TURSO_AUTH_TOKEN=your-turso-token`}</code>
      </pre>

      <p className="muted">
        Register businesses with <code>POST /api/businesses</code> (deliberately
        unauthenticated in v0.1 — see the README), point your Twilio number&apos;s voice
        status callback at <code>/api/twilio/voice</code> and its inbound SMS webhook at{" "}
        <code>/api/twilio/sms</code>, then watch{" "}
        <a href="/stats">/stats</a>.
      </p>
    </>
  );
}
