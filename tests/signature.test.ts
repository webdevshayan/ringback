import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validateTwilioSignature, type TwilioParams } from "@/lib/twilio";

const URL = "https://ringback.example.com/api/twilio/voice";
const AUTH_TOKEN = "twilio-auth-token-for-tests";

const params: TwilioParams = {
  CallSid: "CA1234567890abcdef",
  From: "+15550001111",
  To: "+15550002222",
  CallStatus: "no-answer",
  DialCallStatus: "busy",
};

/** Build the signature exactly as Twilio documents it: HMAC-SHA1 (base64) over
 *  the full URL followed by params sorted alphabetically as name+value. */
function twilioSignature(url: string, requestParams: TwilioParams, token: string): string {
  let data = url;
  for (const key of Object.keys(requestParams).sort()) {
    data += key + requestParams[key];
  }
  return createHmac("sha1", token).update(Buffer.from(data, "utf-8")).digest("base64");
}

describe("validateTwilioSignature", () => {
  it("accepts a correctly signed request", () => {
    const signature = twilioSignature(URL, params, AUTH_TOKEN);
    expect(validateTwilioSignature(URL, params, signature, AUTH_TOKEN)).toBe(true);
  });

  it("is order-independent: the signature is computed over alphabetically sorted params", () => {
    // Same data, deliberately different insertion order.
    const shuffled: TwilioParams = {};
    for (const key of ["CallStatus", "To", "DialCallStatus", "CallSid", "From"]) {
      const value = params[key];
      if (value !== undefined) shuffled[key] = value;
    }
    const signature = twilioSignature(URL, params, AUTH_TOKEN);
    expect(validateTwilioSignature(URL, shuffled, signature, AUTH_TOKEN)).toBe(true);
  });

  it("rejects a tampered parameter value", () => {
    const signature = twilioSignature(URL, params, AUTH_TOKEN);
    const tampered = { ...params, From: "+19999999999" };
    expect(validateTwilioSignature(URL, tampered, signature, AUTH_TOKEN)).toBe(false);
  });

  it("rejects a tampered URL", () => {
    const signature = twilioSignature(URL, params, AUTH_TOKEN);
    expect(
      validateTwilioSignature("https://evil.example.com/api/twilio/voice", params, signature, AUTH_TOKEN)
    ).toBe(false);
  });

  it("rejects a signature made with a different token", () => {
    const signature = twilioSignature(URL, params, "attacker-token");
    expect(validateTwilioSignature(URL, params, signature, AUTH_TOKEN)).toBe(false);
  });

  it("rejects a truncated or garbage signature without throwing", () => {
    expect(validateTwilioSignature(URL, params, "short", AUTH_TOKEN)).toBe(false);
    expect(validateTwilioSignature(URL, params, "not-a-signature-at-all-whatsoever", AUTH_TOKEN)).toBe(false);
  });

  it("includes the query string in the signed data", () => {
    const urlWithQuery = `${URL}?instance=main`;
    const signature = twilioSignature(urlWithQuery, params, AUTH_TOKEN);
    expect(validateTwilioSignature(urlWithQuery, params, signature, AUTH_TOKEN)).toBe(true);
    expect(validateTwilioSignature(URL, params, signature, AUTH_TOKEN)).toBe(false);
  });
});
