/**
 * POST /api/twilio/sms — Twilio inbound SMS webhook.
 *
 * Logs an sms_inbound event, then replies via the configured driver:
 * - body matching /book|appointment|schedule/i -> booking-link reply
 * - anything else -> the default missed-call message
 * The business is resolved by the "To" number (which Twilio number received the
 * text). Responds 204; replies are sent over the REST API, not TwiML.
 */
import { buildBookingReplyMessage, buildMissedCallMessage } from "@/lib/messages";
import { getStore } from "@/lib/store";
import { businessForParams, guardTwilioWebhook, logWebhookError, sendAndLogSms } from "@/lib/webhook";

export const dynamic = "force-dynamic";

const BOOKING_INTENT = /book|appointment|schedule/i;

export async function POST(request: Request): Promise<Response> {
  let guard;
  try {
    guard = await guardTwilioWebhook(request);
  } catch (error) {
    await logWebhookError("sms_webhook_parse", error);
    return Response.json({ error: "invalid webhook body" }, { status: 400 });
  }
  if (!guard.ok) {
    return guard.response;
  }
  const params = guard.params;

  try {
    const from = typeof params.From === "string" ? params.From : "";
    const body = typeof params.Body === "string" ? params.Body : "";
    const smsSid = typeof params.SmsSid === "string" ? params.SmsSid : (params.MessageSid ?? "");
    const store = getStore();
    const business = await businessForParams(params);

    await store.insertEvent({
      kind: "sms_inbound",
      business_id: business?.id ?? null,
      from_number: from,
      payload: {
        to: typeof params.To === "string" ? params.To : "",
        body,
        sms_sid: smsSid,
      },
      via: "twilio",
    });

    if (business === null || !business.active) {
      return new Response(null, { status: 204 });
    }

    const reply = BOOKING_INTENT.test(body)
      ? buildBookingReplyMessage(business)
      : buildMissedCallMessage(business).body;

    await sendAndLogSms(business, from, reply);

    return new Response(null, { status: 204 });
  } catch (error) {
    await logWebhookError("sms_webhook", error);
    return new Response(null, { status: 204 });
  }
}
