/**
 * Twilio integration without the Twilio SDK:
 * - webhook request parsing (form-encoded)
 * - X-Twilio-Signature validation (HMAC-SHA1, node crypto)
 * - SMS sending via the REST API with plain fetch
 * - SmsMock driver for mock mode (no secrets)
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Config } from "./config";

export type TwilioParams = Record<string, string>;

/**
 * Parse a Twilio webhook request body. Twilio posts application/x-www-form-urlencoded;
 * multipart and JSON bodies are also accepted for robustness (tests, proxies).
 */
export async function parseTwilioParams(request: Request): Promise<TwilioParams> {
  const contentType = request.headers.get("content-type") ?? "";
  const params: TwilioParams = {};
  if (contentType.includes("application/json")) {
    const body: unknown = await request.json();
    if (typeof body === "object" && body !== null) {
      for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
        if (typeof value === "string") params[key] = value;
        else if (typeof value === "number" || typeof value === "boolean") params[key] = String(value);
      }
    }
    return params;
  }
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    for (const [key, value] of form.entries()) {
      if (typeof value === "string") params[key] = value;
    }
    return params;
  }
  // Default: application/x-www-form-urlencoded (what Twilio actually sends).
  const text = await request.text();
  for (const [key, value] of new URLSearchParams(text).entries()) {
    // Twilio never sends repeated keys in webhook payloads; first value wins.
    if (!(key in params)) params[key] = value;
  }
  return params;
}

/**
 * Reconstruct the webhook URL as Twilio signed it. Behind a proxy, Next's
 * request.url may carry the internal host, so x-forwarded-proto/x-forwarded-host
 * take precedence when present.
 */
export function webhookUrl(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const url = new URL(request.url);
  if (forwardedHost) {
    const proto = forwardedProto !== null ? forwardedProto.split(",")[0]!.trim() : url.protocol.replace(":", "");
    return `${proto}://${forwardedHost.split(",")[0]!.trim()}${url.pathname}${url.search}`;
  }
  return url.toString();
}

/**
 * Validate X-Twilio-Signature: base64 HMAC-SHA1 over the full request URL with
 * each POST parameter (alphabetically sorted by name) appended as name+value.
 * https://www.twilio.com/docs/usage/security#validating-requests
 */
export function validateTwilioSignature(
  url: string,
  params: TwilioParams,
  signature: string,
  authToken: string
): boolean {
  let data = url;
  for (const key of Object.keys(params).sort()) {
    data += key + params[key];
  }
  const expected = createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
  const expectedBuffer = Buffer.from(expected, "utf-8");
  const signatureBuffer = Buffer.from(signature, "utf-8");
  if (expectedBuffer.length !== signatureBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, signatureBuffer);
}

/** Statuses that mean "nobody picked up". */
export const MISSED_CALL_STATUSES = new Set(["no-answer", "busy", "failed", "voicemail"]);

export interface SmsSendResult {
  sid: string | null;
  status: string;
}

export interface SmsDriver {
  readonly via: "twilio" | "mock";
  /** The number outbound texts are sent from (Twilio number, or a mock marker). */
  readonly fromNumber: string;
  send(input: { to: string; body: string }): Promise<SmsSendResult>;
}

/**
 * Live driver: POST https://api.twilio.com/2010-04-01/Accounts/{SID}/Messages.json
 * with basic auth and a form-encoded body. No SDK.
 */
export class TwilioSmsDriver implements SmsDriver {
  readonly via = "twilio" as const;
  readonly fromNumber: string;
  private readonly accountSid: string;
  private readonly authToken: string;

  constructor(config: Pick<Config, "twilioAccountSid" | "twilioAuthToken" | "twilioFromNumber">) {
    if (
      config.twilioAccountSid === null ||
      config.twilioAuthToken === null ||
      config.twilioFromNumber === null
    ) {
      throw new Error("TwilioSmsDriver requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER");
    }
    this.accountSid = config.twilioAccountSid;
    this.authToken = config.twilioAuthToken;
    this.fromNumber = config.twilioFromNumber;
  }

  async send(input: { to: string; body: string }): Promise<SmsSendResult> {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.accountSid)}/Messages.json`;
    const body = new URLSearchParams({
      To: input.to,
      From: this.fromNumber,
      Body: input.body,
    }).toString();
    const auth = Buffer.from(`${this.accountSid}:${this.authToken}`, "utf-8").toString("base64");
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
    } catch (cause) {
      throw new Error(`Twilio request failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    const responseText = await response.text();
    if (!response.ok) {
      throw new Error(`Twilio API error (HTTP ${response.status}): ${responseText.slice(0, 500)}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(responseText) as unknown;
    } catch {
      throw new Error(`Twilio returned non-JSON response (HTTP ${response.status})`);
    }
    const record = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
    const sid = typeof record.sid === "string" ? record.sid : null;
    const status = typeof record.status === "string" ? record.status : "unknown";
    return { sid, status };
  }
}

/**
 * Mock driver: records every "sent" SMS by returning a fake sid. The caller
 * (webhook route) logs the sms_sent event with via='mock', so the full flow
 * works end-to-end with zero secrets.
 */
export class SmsMockDriver implements SmsDriver {
  readonly via = "mock" as const;
  readonly fromNumber: string;

  constructor(fromNumber: string | null) {
    this.fromNumber = fromNumber ?? "mock-sender";
  }

  async send(input: { to: string; body: string }): Promise<SmsSendResult> {
    void input;
    return { sid: `mock_${randomUUID()}`, status: "mock-sent" };
  }
}

export function createSmsDriver(config: Config): SmsDriver {
  if (config.smsMode === "live") {
    return new TwilioSmsDriver(config);
  }
  return new SmsMockDriver(config.twilioFromNumber);
}
