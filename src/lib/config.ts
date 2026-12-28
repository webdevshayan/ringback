/**
 * Environment configuration and mode detection.
 *
 * Modes:
 * - Live SMS ("twilio" driver) requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
 *   TWILIO_FROM_NUMBER. Any of them missing -> mock mode (SmsMock driver, via='mock').
 * - Turso storage requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN. Either missing ->
 *   local JSONL fallback store (UI shows a banner).
 *
 * getConfig() reads process.env on every call (no module-level caching) so tests can
 * stub environment variables freely.
 */

export interface Config {
  /** SMS driver mode: "live" uses the Twilio REST API, "mock" records into events. */
  smsMode: "live" | "mock";
  /** Storage mode: "turso" or the "jsonl" dev fallback. */
  storeMode: "turso" | "jsonl";
  twilioAccountSid: string | null;
  twilioAuthToken: string | null;
  twilioFromNumber: string | null;
  defaultBookingUrl: string;
  tursoDatabaseUrl: string | null;
  tursoAuthToken: string | null;
  /** JSONL fallback file path. */
  devStorePath: string;
}

/** Used when neither a business booking_url nor DEFAULT_BOOKING_URL is set. */
export const FALLBACK_BOOKING_URL = "https://example.com/book";

/** Default JSONL fallback store path, relative to the process working directory. */
export const DEFAULT_DEV_STORE_PATH = "data/ringback.jsonl";

function nonEmpty(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getConfig(): Config {
  const twilioAccountSid = nonEmpty(process.env.TWILIO_ACCOUNT_SID);
  const twilioAuthToken = nonEmpty(process.env.TWILIO_AUTH_TOKEN);
  const twilioFromNumber = nonEmpty(process.env.TWILIO_FROM_NUMBER);

  const tursoDatabaseUrl = nonEmpty(process.env.TURSO_DATABASE_URL);
  const tursoAuthToken = nonEmpty(process.env.TURSO_AUTH_TOKEN);

  return {
    smsMode:
      twilioAccountSid !== null && twilioAuthToken !== null && twilioFromNumber !== null
        ? "live"
        : "mock",
    storeMode:
      tursoDatabaseUrl !== null && tursoAuthToken !== null ? "turso" : "jsonl",
    twilioAccountSid,
    twilioAuthToken,
    twilioFromNumber,
    defaultBookingUrl: nonEmpty(process.env.DEFAULT_BOOKING_URL) ?? FALLBACK_BOOKING_URL,
    tursoDatabaseUrl,
    tursoAuthToken,
    devStorePath: nonEmpty(process.env.DEV_STORE_PATH) ?? DEFAULT_DEV_STORE_PATH,
  };
}
