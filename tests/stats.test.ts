import { describe, expect, it } from "vitest";
import { JsonlStore } from "@/lib/store-jsonl";
import type { RingbackEvent } from "@/lib/types";

/**
 * Stats aggregation and the 24h window against the JSONL store, seeded with
 * fixed timestamps so the window arithmetic is deterministic.
 */
describe("JsonlStore.getStats", () => {
  it("aggregates counts by kind and via, splitting texts by driver", async () => {
    const store = new JsonlStore("/tmp/ringback-stats-test-does-not-exist.jsonl");
    const seed: RingbackEvent[] = [
      // Recent (now is 2026-01-15T12:00:00Z, cutoff 2026-01-14T12:00:00Z).
      { id: "e1", kind: "call_missed", business_id: "b1", from_number: "+15550001111", payload: {}, via: "twilio", created_at: "2026-01-15T10:00:00.000Z" },
      { id: "e2", kind: "sms_sent", business_id: "b1", from_number: "+15550001111", payload: {}, via: "twilio", created_at: "2026-01-15T11:00:00.000Z" },
      { id: "e3", kind: "sms_inbound", business_id: "b1", from_number: "+15550001111", payload: {}, via: "twilio", created_at: "2026-01-15T11:30:00.000Z" },
      { id: "e4", kind: "error", business_id: null, from_number: null, payload: { stage: "test" }, via: "twilio", created_at: "2026-01-15T11:40:00.000Z" },
      // Exactly on the 24h cutoff boundary — still inside the window (>=).
      { id: "e5", kind: "sms_sent", business_id: "b1", from_number: "+15550001111", payload: {}, via: "mock", created_at: "2026-01-14T12:00:00.000Z" },
      // Older than 24h.
      { id: "e6", kind: "call_missed", business_id: "b1", from_number: "+15550002222", payload: {}, via: "twilio", created_at: "2026-01-14T09:00:00.000Z" },
      { id: "e7", kind: "sms_sent", business_id: "b1", from_number: "+15550002222", payload: {}, via: "mock", created_at: "2026-01-14T10:00:00.000Z" },
    ];
    const lines = [
      { table: "businesses" as const, id: "b1", phone_to: "+15557654321", name: "Glow Clinic", booking_url: "https://x.example", timezone: "UTC", hours_json: {}, active: true, created_at: "2026-01-01T00:00:00.000Z" },
      ...seed.map((event) => ({ table: "events" as const, ...event })),
    ];
    const content = lines.map((line) => JSON.stringify(line)).join("\n");
    // Write through the store itself by seeding a temp file via insertEvent is
    // not possible with fixed timestamps, so write the file directly.
    const { writeFileSync } = await import("node:fs");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const path = join(mkdtempSync(join(tmpdir(), "ringback-stats-")), "ringback.jsonl");
    writeFileSync(path, `${content}\n`, "utf-8");

    const seededStore = new JsonlStore(path);
    const stats = await seededStore.getStats(new Date("2026-01-15T12:00:00.000Z"));

    expect(stats.callsHandled).toBe(2);
    expect(stats.textsSent).toBe(3);
    expect(stats.textsVia.twilio).toBe(1);
    expect(stats.textsVia.mock).toBe(2);
    expect(stats.smsInbound).toBe(1);
    expect(stats.last24h.callsHandled).toBe(1);
    expect(stats.last24h.textsSent).toBe(2);
    expect(stats.last24h.smsInbound).toBe(1);
  });

  it("returns zeros for an empty store", async () => {
    const store = new JsonlStore("/tmp/ringback-stats-empty-does-not-exist.jsonl");
    const stats = await store.getStats(new Date("2026-01-15T12:00:00.000Z"));
    expect(stats).toEqual({
      callsHandled: 0,
      textsSent: 0,
      textsVia: { twilio: 0, mock: 0 },
      smsInbound: 0,
      last24h: { callsHandled: 0, textsSent: 0, smsInbound: 0 },
    });
  });
});
