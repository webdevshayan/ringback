/**
 * GET /api/businesses — list businesses.
 * POST /api/businesses — create a business {name, phone_to, booking_url?, timezone?, hours_json?}.
 *
 * SECURITY NOTE (v0.1, deliberate): this endpoint is UNAUTHENTICATED. ringback
 * v0.1 ships without auth so operators can wire it up quickly; anyone who can
 * reach the deployment can read and create businesses. Auth is the first roadmap
 * item (see README). Do not expose a production deployment publicly.
 *
 * POST returns 201 with the created business, 400 on validation errors,
 * 409 when phone_to already exists.
 */
import { timingSafeEqual } from "node:crypto";
import { createHash } from "node:crypto";
import { getConfig } from "@/lib/config";
import {
  ValidationError,
  requireHttpUrl,
  requirePhone,
  requireString,
  requireTimeZone,
  validateHoursJson,
} from "@/lib/validation";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const store = getStore();
    await store.ensureSchema();
    return Response.json({
      businesses: await store.listBusinesses(),
      store_mode: store.mode,
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "failed to list businesses" },
      { status: 500 }
    );
  }
}


/** Optional write gate: set BUSINESS_API_KEY to require it (header or ?key=) on
 * mutating endpoints. Unset keeps the documented v0.1 open behaviour. */
function timingSafeMatch(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function writeAuthorized(request: Request): boolean {
  const required = process.env.BUSINESS_API_KEY;
  if (!required) return true; // documented v0.1 behaviour
  const given = new URL(request.url).searchParams.get("key")
    ?? (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  return timingSafeMatch(given, required);
}

export async function POST(request: Request): Promise<Response> {
  if (!writeAuthorized(request)) {
    return Response.json({ error: "missing or invalid API key (set BUSINESS_API_KEY on the server, send it as Authorization: Bearer or ?key=)" }, { status: 401 });
  }
  const store = getStore();
  try {
    await store.ensureSchema();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "request body must be valid JSON" }, { status: 400 });
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return Response.json({ error: "request body must be a JSON object" }, { status: 400 });
    }
    const input = body as Record<string, unknown>;

    const config = getConfig();
    const name = requireString(input.name, "name", 120);
    const phoneTo = requirePhone(input.phone_to, "phone_to");
    // booking_url falls back to DEFAULT_BOOKING_URL (see .env.example).
    const bookingUrl =
      input.booking_url === undefined || input.booking_url === null
        ? config.defaultBookingUrl
        : requireHttpUrl(input.booking_url, "booking_url");
    const timezone =
      input.timezone === undefined || input.timezone === null
        ? "UTC"
        : requireTimeZone(input.timezone, "timezone");
    // Default hours: Mon-Fri 09:00-17:00 in the business timezone.
    const hoursJson =
      input.hours_json === undefined || input.hours_json === null
        ? DEFAULT_HOURS
        : validateHoursJson(input.hours_json, "hours_json");

    const existing = await store.findBusinessByPhone(phoneTo);
    if (existing !== null) {
      return Response.json(
        { error: `a business with phone_to ${phoneTo} already exists` },
        { status: 409 }
      );
    }

    const business = await store.insertBusiness({
      name,
      phone_to: phoneTo,
      booking_url: bookingUrl,
      timezone,
      hours_json: hoursJson,
    });
    return Response.json({ business }, { status: 201 });
  } catch (error) {
    if (error instanceof ValidationError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "failed to create business" },
      { status: 500 }
    );
  }
}

const DEFAULT_HOURS = {
  mon: { open: "09:00", close: "17:00" },
  tue: { open: "09:00", close: "17:00" },
  wed: { open: "09:00", close: "17:00" },
  thu: { open: "09:00", close: "17:00" },
  fri: { open: "09:00", close: "17:00" },
} as const;
