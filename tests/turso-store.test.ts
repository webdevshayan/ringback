import { afterEach, describe, expect, it, vi } from "vitest";
import { TursoStore } from "@/lib/turso";
import type { TursoArg } from "@/lib/turso";

/**
 * TursoStore against a fake implementation of the HTTP v2 pipeline API
 * (stubbed global fetch). Verifies request shape (URL, bearer auth, typed
 * args) and response parsing end-to-end without network access.
 */

interface FakeRow {
  [column: string]: string | number | null;
}

const BUSINESS_COLS = ["id", "phone_to", "name", "booking_url", "timezone", "hours_json", "active", "created_at"];
const EVENT_COLS = ["id", "kind", "business_id", "from_number", "payload", "via", "created_at"];

function decodeArg(a: TursoArg | undefined): string | number | null {
  if (a === undefined || a.type === "null") return null;
  return a.value;
}

function encodeValue(value: string | number | null): Record<string, unknown> {
  if (value === null) return { type: "null" };
  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { type: "integer", value }
      : { type: "float", value };
  }
  return { type: "text", value };
}

function createFakeTurso() {
  const businesses: FakeRow[] = [];
  const events: FakeRow[] = [];
  let lastRequestUrl = "";
  let lastAuthHeader = "";
  /** When true, every statement returns a pipeline error result. */
  let failAll = false;

  async function fakeFetch(url: unknown, init?: { headers?: Record<string, string>; body?: string }): Promise<Response> {
    lastRequestUrl = String(url);
    lastAuthHeader = init?.headers?.Authorization ?? "";
    const body: unknown = JSON.parse(init?.body ?? "{}");
    const requests = (body as { requests?: Array<{ type: string; stmt?: { sql?: string; args?: TursoArg[] } }> })
      .requests ?? [];
    const results: Array<Record<string, unknown>> = [];
    for (const request of requests) {
      if (request.type !== "execute") {
        results.push({ type: "ok" });
        continue;
      }
      if (failAll) {
        results.push({ type: "error", error: { message: "injected failure" } });
        continue;
      }
      const sql = request.stmt?.sql ?? "";
      const args = (request.stmt?.args ?? []).map(decodeArg);
      try {
        results.push(execute(sql, args));
      } catch (error) {
        results.push({
          type: "error",
          error: { message: error instanceof Error ? error.message : String(error) },
        });
      }
    }
    const payload = JSON.stringify({ results });
    return new Response(payload, { status: 200, headers: { "Content-Type": "application/json" } });
  }

  function execute(sql: string, args: Array<string | number | null>): Record<string, unknown> {
    if (/^CREATE (TABLE|INDEX)/i.test(sql)) return ok([], []);
    if (/INSERT INTO businesses/i.test(sql)) {
      businesses.push({
        id: String(args[0]),
        phone_to: String(args[1]),
        name: String(args[2]),
        booking_url: String(args[3]),
        timezone: String(args[4]),
        hours_json: String(args[5]),
        active: Number(args[6]),
        created_at: String(args[7]),
      });
      return ok([], []);
    }
    if (/INSERT INTO events/i.test(sql)) {
      events.push({
        id: String(args[0]),
        kind: String(args[1]),
        business_id: args[2] === null || args[2] === undefined ? null : String(args[2]),
        from_number: args[3] === null || args[3] === undefined ? null : String(args[3]),
        payload: String(args[4]),
        via: String(args[5]),
        created_at: String(args[6]),
      });
      return ok([], []);
    }
    if (/SELECT \* FROM businesses WHERE phone_to = \?/i.test(sql)) {
      const phone = String(args[0]);
      const rows = businesses.filter((r) => r.phone_to === phone).slice(0, 1);
      return ok(BUSINESS_COLS, rows);
    }
    if (/SELECT \* FROM businesses ORDER BY created_at DESC/i.test(sql)) {
      const rows = [...businesses].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return ok(BUSINESS_COLS, rows);
    }
    if (/SELECT id FROM events WHERE kind = 'call_missed'/i.test(sql)) {
      const callSid = String(args[0]);
      const rows = events.filter(
        (r) => r.kind === "call_missed" && (JSON.parse(String(r.payload)) as { call_sid?: string }).call_sid === callSid
      ).slice(0, 1).map((r) => ({ id: String(r.id) }));
      return ok(["id"], rows);
    }
    if (/SELECT \* FROM events ORDER BY created_at DESC/i.test(sql)) {
      const limit = Number(args[0]);
      const rows = [...events]
        .map((row, index) => ({ row, index }))
        .sort(
          (a, b) =>
            String(b.row.created_at).localeCompare(String(a.row.created_at)) || b.index - a.index
        )
        .slice(0, limit)
        .map((entry) => entry.row);
      return ok(EVENT_COLS, rows);
    }
    if (/GROUP BY kind, via/i.test(sql)) {
      const cutoff = sql.toLowerCase().includes("created_at >=") ? String(args[0]) : null;
      const counts = new Map<string, { kind: string; via: string; n: number }>();
      for (const row of events) {
        if (cutoff !== null && String(row.created_at) < cutoff) continue;
        const key = `${row.kind}|${row.via}`;
        const entry = counts.get(key) ?? { kind: String(row.kind), via: String(row.via), n: 0 };
        entry.n += 1;
        counts.set(key, entry);
      }
      return ok(["kind", "via", "n"], [...counts.values()].sort((a, b) => a.kind.localeCompare(b.kind)));
    }
    throw new Error(`fake Turso cannot handle SQL: ${sql}`);
  }

  function ok(cols: string[], rows: FakeRow[]): Record<string, unknown> {
    return {
      type: "ok",
      response: {
        result: {
          cols: cols.map((name) => ({ name })),
          rows: rows.map((row) => cols.map((c) => encodeValue(row[c] ?? null))),
        },
      },
    };
  }

  return {
    fakeFetch,
    lastRequestUrl: () => lastRequestUrl,
    lastAuthHeader: () => lastAuthHeader,
    setFailAll: (value: boolean): void => {
      failAll = value;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TursoStore against a fake pipeline API", () => {
  it("creates the schema, inserts and reads businesses", async () => {
    const fake = createFakeTurso();
    vi.stubGlobal("fetch", fake.fakeFetch);
    const store = new TursoStore("libsql://test-db.turso.io", "turso-token");

    await store.ensureSchema();
    expect(fake.lastRequestUrl()).toBe("https://test-db.turso.io/v2/pipeline");
    expect(fake.lastAuthHeader()).toBe("Bearer turso-token");

    const created = await store.insertBusiness({
      phone_to: "+15557654321",
      name: "Glow Clinic",
      booking_url: "https://glow.example/book",
      timezone: "Asia/Karachi",
      hours_json: { mon: { open: "09:00", close: "17:00" } },
    });
    expect(created.id).toBeTruthy();

    const found = await store.findBusinessByPhone("+15557654321");
    expect(found).not.toBeNull();
    expect(found?.name).toBe("Glow Clinic");
    expect(found?.timezone).toBe("Asia/Karachi");
    expect(found?.active).toBe(true);
    expect(found?.hours_json.mon).toEqual({ open: "09:00", close: "17:00" });

    expect(await store.findBusinessByPhone("+15550009999")).toBeNull();
    expect(await store.listBusinesses()).toHaveLength(1);
  });

  it("inserts events, dedupes by call_sid, and lists newest first", async () => {
    const fake = createFakeTurso();
    vi.stubGlobal("fetch", fake.fakeFetch);
    const store = new TursoStore("libsql://test-db.turso.io", "turso-token");
    await store.ensureSchema();

    await store.insertEvent({
      kind: "call_missed",
      business_id: "b1",
      from_number: "+15550001111",
      payload: { call_sid: "CA-1" },
      via: "twilio",
    });
    await store.insertEvent({
      kind: "sms_sent",
      business_id: "b1",
      from_number: "+15550001111",
      payload: { body: "We're closed" },
      via: "mock",
    });

    expect(await store.hasCallMissedEvent("CA-1")).toBe(true);
    expect(await store.hasCallMissedEvent("CA-other")).toBe(false);

    const listed = await store.listEvents(10);
    expect(listed).toHaveLength(2);
    expect(listed[0]?.kind).toBe("sms_sent");
    expect(listed[0]?.via).toBe("mock");
    expect(listed[0]?.payload.body).toBe("We're closed");
    expect(listed[1]?.kind).toBe("call_missed");
  });

  it("aggregates stats through SQL group-by queries", async () => {
    const fake = createFakeTurso();
    vi.stubGlobal("fetch", fake.fakeFetch);
    const store = new TursoStore("libsql://test-db.turso.io", "turso-token");
    await store.ensureSchema();

    await store.insertEvent({ kind: "call_missed", business_id: "b1", from_number: "+1", payload: {}, via: "twilio" });
    await store.insertEvent({ kind: "sms_sent", business_id: "b1", from_number: "+1", payload: {}, via: "twilio" });
    await store.insertEvent({ kind: "sms_sent", business_id: "b1", from_number: "+1", payload: {}, via: "mock" });
    await store.insertEvent({ kind: "sms_inbound", business_id: "b1", from_number: "+1", payload: {}, via: "twilio" });

    // All events were created "just now", so they are inside the 24h window.
    const stats = await store.getStats(new Date());
    expect(stats.callsHandled).toBe(1);
    expect(stats.textsSent).toBe(2);
    expect(stats.textsVia.twilio).toBe(1);
    expect(stats.textsVia.mock).toBe(1);
    expect(stats.smsInbound).toBe(1);
    expect(stats.last24h).toEqual({ callsHandled: 1, textsSent: 2, smsInbound: 1 });
  });

  it("surfaces pipeline errors as thrown errors", async () => {
    const fake = createFakeTurso();
    vi.stubGlobal("fetch", fake.fakeFetch);
    const store = new TursoStore("libsql://test-db.turso.io", "turso-token");
    await store.ensureSchema();

    fake.setFailAll(true);
    await expect(store.listBusinesses()).rejects.toThrow(/injected failure/);
    // A failed ensureSchema is not memoized: the next call retries.
    fake.setFailAll(false);
    await store.ensureSchema();
    await expect(store.listBusinesses()).resolves.toEqual([]);
  });
});
