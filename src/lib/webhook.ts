/**
 * Shared logic for Twilio webhook routes: signature validation and the
 * send-reply-then-log sequence (calls the SMS driver, logs sms_sent or error).
 *
 * Note on `via`: call_missed and sms_inbound events always arrive over a Twilio
 * webhook, so they are logged with via='twilio' even in mock mode. Only sms_sent
 * reflects the driver actually used ('twilio' or 'mock').
 */
import { getConfig } from "./config";
import { getStore } from "./store";
import type { Business } from "./types";
import {
  createSmsDriver,
  parseTwilioParams,
  validateTwilioSignature,
  webhookUrl,
  type TwilioParams,
} from "./twilio";

export interface WebhookGuard {
  ok: true;
  params: TwilioParams;
}

export interface WebhookRejection {
  ok: false;
  response: Response;
}

/**
 * Parse webhook params and validate X-Twilio-Signature against
 * TWILIO_AUTH_TOKEN. Fail closed: when the token is unset the webhook is
 * rejected with 503 unless TWILIO_WEBHOOK_MOCK=1 is set explicitly, which
 * opts into skipping signature checks for local development only.
 */
export async function guardTwilioWebhook(request: Request): Promise<WebhookGuard | WebhookRejection> {
  const config = getConfig();
  const params = await parseTwilioParams(request);
  if (config.twilioAuthToken === null) {
    if (process.env.TWILIO_WEBHOOK_MOCK === "1") {
      return { ok: true, params };
    }
    return {
      ok: false,
      response: Response.json(
        {
          error: "webhook authentication unavailable: TWILIO_AUTH_TOKEN is unset",
          hint: "Set TWILIO_AUTH_TOKEN so inbound webhooks can be signature-verified. For local-only testing without secrets, set TWILIO_WEBHOOK_MOCK=1 explicitly.",
        },
        { status: 503 },
      ),
    };
  }
  const signature = request.headers.get("x-twilio-signature");
  if (
    signature === null ||
    !validateTwilioSignature(webhookUrl(request), params, signature, config.twilioAuthToken)
  ) {
    return {
      ok: false,
      response: Response.json({ error: "invalid Twilio signature" }, { status: 403 }),
    };
  }
  return { ok: true, params };
}

/** Look up the business a webhook is addressed to (the "To" number). */
export async function businessForParams(params: TwilioParams): Promise<Business | null> {
  const to = typeof params.To === "string" ? params.To : (params.Called ?? "");
  const store = getStore();
  await store.ensureSchema();
  const { normalizePhone } = await import("./validation");
  const normalized = normalizePhone(to);
  if (normalized === null) return null;
  return store.findBusinessByPhone(normalized);
}

/**
 * Send `body` to `to` using the configured driver and log the sms_sent event
 * (or an error event when sending fails). Never throws.
 */
export async function sendAndLogSms(
  business: Business | null,
  to: string,
  body: string
): Promise<void> {
  const config = getConfig();
  const store = getStore();
  const driver = createSmsDriver(config);
  try {
    const result = await driver.send({ to, body });
    await store.insertEvent({
      kind: "sms_sent",
      business_id: business?.id ?? null,
      from_number: to,
      payload: {
        to,
        from: driver.fromNumber,
        body,
        sid: result.sid,
        status: result.status,
      },
      via: driver.via,
    });
  } catch (cause) {
    await store.insertEvent({
      kind: "error",
      business_id: business?.id ?? null,
      from_number: to,
      payload: {
        stage: "sms_send",
        to,
        body,
        message: cause instanceof Error ? cause.message : String(cause),
      },
      via: driver.via,
    });
  }
}

/** Best-effort error logging for webhook handlers; never throws. */
export async function logWebhookError(stage: string, error: unknown): Promise<void> {
  try {
    const store = getStore();
    await store.ensureSchema();
    await store.insertEvent({
      kind: "error",
      payload: { stage, message: error instanceof Error ? error.message : String(error) },
      via: "twilio",
    });
  } catch {
    // Nothing more we can do.
  }
}
