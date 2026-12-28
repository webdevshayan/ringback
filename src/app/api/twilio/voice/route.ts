/**
 * POST /api/twilio/voice — Twilio voice status callback.
 *
 * Twilio POSTs form-encoded params (CallSid, From, To, CallStatus, and
 * DialCallStatus when the call used <Dial>). The X-Twilio-Signature header is
 * validated when TWILIO_AUTH_TOKEN is set (skipped in mock mode). When the call
 * was missed (DialCallStatus or CallStatus in no-answer|busy|failed|voicemail),
 * the business for the "To" number is looked up, opening hours are checked in the
 * business timezone, and the caller gets the right text back. Always responds 204
 * (or 403 on a bad signature).
 *
 * SECURITY NOTE (v0.1): see README — this endpoint is intentionally unauthenticated
 * apart from the Twilio signature check.
 */
import { buildMissedCallMessage } from "@/lib/messages";
import { getStore } from "@/lib/store";
import { MISSED_CALL_STATUSES } from "@/lib/twilio";
import { businessForParams, guardTwilioWebhook, logWebhookError, sendAndLogSms } from "@/lib/webhook";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let guard;
  try {
    guard = await guardTwilioWebhook(request);
  } catch (error) {
    await logWebhookError("voice_webhook_parse", error);
    return Response.json({ error: "invalid webhook body" }, { status: 400 });
  }
  if (!guard.ok) {
    return guard.response;
  }
  const params = guard.params;

  try {
    const callStatus =
      (typeof params.DialCallStatus === "string" && params.DialCallStatus.length > 0
        ? params.DialCallStatus
        : undefined) ??
      (typeof params.CallStatus === "string" ? params.CallStatus : "") ??
      "";

    if (!MISSED_CALL_STATUSES.has(callStatus)) {
      // Call was answered, queued, or is just an intermediate status update.
      return new Response(null, { status: 204 });
    }

    const business = await businessForParams(params);
    if (business === null || !business.active) {
      // Unknown or disabled number: nothing to do, but the call still happened.
      return new Response(null, { status: 204 });
    }

    const callSid = typeof params.CallSid === "string" ? params.CallSid : "";
    const from = typeof params.From === "string" ? params.From : "";
    const store = getStore();

    // Twilio can deliver several status callbacks per call; never double-text.
    if (callSid.length > 0 && (await store.hasCallMissedEvent(callSid))) {
      return new Response(null, { status: 204 });
    }

    const message = buildMissedCallMessage(business);

    await store.insertEvent({
      kind: "call_missed",
      business_id: business.id,
      from_number: from,
      payload: {
        call_sid: callSid,
        call_status: callStatus,
        to: typeof params.To === "string" ? params.To : "",
        message_variant: message.variant,
      },
      via: "twilio",
    });

    await sendAndLogSms(business, from, message.body);

    return new Response(null, { status: 204 });
  } catch (error) {
    await logWebhookError("voice_webhook", error);
    return new Response(null, { status: 204 });
  }
}
