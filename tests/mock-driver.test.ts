process.env.TWILIO_WEBHOOK_MOCK = "1"; // explicit local-dev bypass: these tests run the webhook flow without Twilio secrets
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as voicePost } from "@/app/api/twilio/voice/route";
import { POST as smsPost } from "@/app/api/twilio/sms/route";
import { __resetStoreForTests, getStore } from "@/lib/store";

/**
 * Route-level integration tests in mock mode (no Twilio credentials): the
 * SmsMock driver "sends" and every message is persisted as an event with
 * via='mock' through the JSONL fallback store.
 */

const ENV_KEYS = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "TURSO_DATABASE_URL",
  "TURSO_AUTH_TOKEN",
  "DEV_STORE_PATH",
  "DEFAULT_BOOKING_URL",
] as const;

let savedEnv: Record<string, string | undefined> = {};
let storePath = "";

function jsonlRequest(path: string, params: Record<string, string>): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  storePath = join(mkdtempSync(join(tmpdir(), "ringback-test-")), "ringback.jsonl");
  process.env.DEV_STORE_PATH = storePath;
  __resetStoreForTests();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  __resetStoreForTests();
  rmSync(storePath, { force: true });
});

async function seedBusiness(): Promise<void> {
  const store = getStore();
  await store.ensureSchema();
  await store.insertBusiness({
    name: "Glow Clinic",
    phone_to: "+15557654321",
    booking_url: "https://glow.example/book",
    timezone: "Asia/Karachi",
    hours_json: {}, // Always closed -> deterministic after-hours message.
  });
}

describe("mock mode voice webhook", () => {
  it("records call_missed and a mock sms_sent for a no-answer call", async () => {
    await seedBusiness();
    const response = await voicePost(
      jsonlRequest("/api/twilio/voice", {
        CallSid: "CA-mock-1",
        From: "+15550001111",
        To: "+15557654321",
        CallStatus: "no-answer",
      })
    );
    expect(response.status).toBe(204);

    const store = getStore();
    const events = await store.listEvents(50);
    const missed = events.filter((e) => e.kind === "call_missed");
    const sent = events.filter((e) => e.kind === "sms_sent");
    expect(missed).toHaveLength(1);
    expect(missed[0]?.via).toBe("twilio");
    expect(missed[0]?.from_number).toBe("+15550001111");
    expect(missed[0]?.payload.call_sid).toBe("CA-mock-1");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.via).toBe("mock");
    expect(sent[0]?.from_number).toBe("+15550001111");
    expect(sent[0]?.payload.body).toBe(
      "We're closed. Book anytime: https://glow.example/book"
    );
    expect(String(sent[0]?.payload.sid)).toMatch(/^mock_/);

    // The raw file really contains the recorded mock SMS.
    const raw = readFileSync(storePath, "utf-8");
    expect(raw).toContain('"via":"mock"');
  });

  it("does not double-text when Twilio fires the same CallSid twice", async () => {
    await seedBusiness();
    const params = {
      CallSid: "CA-dedupe",
      From: "+15550001111",
      To: "+15557654321",
      CallStatus: "busy",
    };
    expect((await voicePost(jsonlRequest("/api/twilio/voice", params))).status).toBe(204);
    expect((await voicePost(jsonlRequest("/api/twilio/voice", params))).status).toBe(204);
    const sent = (await getStore().listEvents(50)).filter((e) => e.kind === "sms_sent");
    expect(sent).toHaveLength(1);
  });

  it("ignores answered calls and unknown businesses", async () => {
    await seedBusiness();
    expect(
      (
        await voicePost(
          jsonlRequest("/api/twilio/voice", {
            CallSid: "CA-answered",
            From: "+15550001111",
            To: "+15557654321",
            CallStatus: "completed",
          })
        )
      ).status
    ).toBe(204);
    expect(
      (
        await voicePost(
          jsonlRequest("/api/twilio/voice", {
            CallSid: "CA-unknown",
            From: "+15550001111",
            To: "+15559999999",
            CallStatus: "no-answer",
          })
        )
      ).status
    ).toBe(204);
    const events = await getStore().listEvents(50);
    expect(events).toHaveLength(0);
  });

  it("rejects an invalid signature when TWILIO_AUTH_TOKEN is set", async () => {
    await seedBusiness();
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "test-token";
    process.env.TWILIO_FROM_NUMBER = "+15550004444";
    const response = await voicePost(
      jsonlRequest("/api/twilio/voice", {
        CallSid: "CA-signed",
        From: "+15550001111",
        To: "+15557654321",
        CallStatus: "no-answer",
      })
    );
    expect(response.status).toBe(403);
    expect(await getStore().listEvents(50)).toHaveLength(0);
  });
});

describe("mock mode inbound SMS webhook", () => {
  it("replies with the booking link when the body says BOOK", async () => {
    await seedBusiness();
    const response = await smsPost(
      jsonlRequest("/api/twilio/sms", {
        SmsSid: "SM-in-1",
        From: "+15550001111",
        To: "+15557654321",
        Body: "hi, I want to BOOK tomorrow",
      })
    );
    expect(response.status).toBe(204);
    const events = await getStore().listEvents(50);
    const inbound = events.filter((e) => e.kind === "sms_inbound");
    const sent = events.filter((e) => e.kind === "sms_sent");
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.payload.body).toBe("hi, I want to BOOK tomorrow");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.via).toBe("mock");
    expect(sent[0]?.payload.body).toBe("Book online — Glow Clinic: https://glow.example/book");
  });

  it("replies with the default missed-call message for other bodies", async () => {
    await seedBusiness();
    expect(
      (
        await smsPost(
          jsonlRequest("/api/twilio/sms", {
            SmsSid: "SM-in-2",
            From: "+15550001111",
            To: "+15557654321",
            Body: "what are your hours?",
          })
        )
      ).status
    ).toBe(204);
    const sent = (await getStore().listEvents(50)).filter((e) => e.kind === "sms_sent");
    expect(sent[0]?.payload.body).toBe("We're closed. Book anytime: https://glow.example/book");
  });

  it("matches appointment and schedule too", async () => {
    await seedBusiness();
    for (const body of ["can I get an appointment", "schedule me in", "BOOK"]) {
      const response = await smsPost(
        jsonlRequest("/api/twilio/sms", {
          SmsSid: `SM-${body}`,
          From: "+15550001111",
          To: "+15557654321",
          Body: body,
        })
      );
      expect(response.status).toBe(204);
    }
    const sent = (await getStore().listEvents(50)).filter((e) => e.kind === "sms_sent");
    expect(sent).toHaveLength(3);
    expect(sent.every((e) => String(e.payload.body).startsWith("Book online —"))).toBe(true);
  });
});
