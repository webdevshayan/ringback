import { describe, expect, it } from "vitest";
import { parseTwilioParams, webhookUrl } from "@/lib/twilio";

function formRequest(body: string, headers: Record<string, string> = {}): Request {
  return new Request("https://ringback.example.com/api/twilio/voice", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body,
  });
}

describe("parseTwilioParams", () => {
  it("parses a form-encoded Twilio webhook body with URL decoding", async () => {
    const request = formRequest(
      "CallSid=CA1234567890&From=%2B15550001111&To=%2B15550002222&CallStatus=no-answer&DialCallStatus=busy"
    );
    const params = await parseTwilioParams(request);
    expect(params).toEqual({
      CallSid: "CA1234567890",
      From: "+15550001111",
      To: "+15550002222",
      CallStatus: "no-answer",
      DialCallStatus: "busy",
    });
  });

  it("decodes special characters in Body", async () => {
    const body = "Body=" + encodeURIComponent("please BOOK me —thanks &co");
    const params = await parseTwilioParams(formRequest(body));
    expect(params.Body).toBe("please BOOK me —thanks &co");
  });

  it("parses a JSON body when the content type is JSON", async () => {
    const request = new Request("https://ringback.example.com/api/twilio/sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ From: "+15550001111", Body: "book", NumMedia: 0 }),
    });
    const params = await parseTwilioParams(request);
    expect(params.From).toBe("+15550001111");
    expect(params.Body).toBe("book");
    expect(params.NumMedia).toBe("0");
  });

  it("parses a multipart body", async () => {
    const form = new FormData();
    form.set("From", "+15550001111");
    form.set("Body", "appointment please");
    // No manual Content-Type: undici generates it with the boundary.
    const request = new Request("https://ringback.example.com/api/twilio/sms", {
      method: "POST",
      body: form,
    });
    expect(request.headers.get("content-type")).toContain("multipart/form-data");
    const params = await parseTwilioParams(request);
    expect(params.From).toBe("+15550001111");
    expect(params.Body).toBe("appointment please");
  });

  it("keeps the first value when a key repeats", async () => {
    const params = await parseTwilioParams(formRequest("CallStatus=no-answer&CallStatus=completed"));
    expect(params.CallStatus).toBe("no-answer");
  });
});

describe("webhookUrl", () => {
  it("uses the request URL as-is without proxy headers", () => {
    const request = new Request("https://ringback.example.com/api/twilio/voice?x=1", {
      method: "POST",
      body: "",
    });
    expect(webhookUrl(request)).toBe("https://ringback.example.com/api/twilio/voice?x=1");
  });

  it("rebuilds the URL from x-forwarded headers behind a proxy", () => {
    const request = new Request("http://internal-host:3000/api/twilio/voice", {
      method: "POST",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "ringback.example.com",
      },
      body: "",
    });
    expect(webhookUrl(request)).toBe("https://ringback.example.com/api/twilio/voice");
  });
});
