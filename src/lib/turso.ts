/**
 * Turso storage backed by the HTTP v2 pipeline API via plain fetch:
 * POST https://{dbHost}/v2/pipeline with Bearer TURSO_AUTH_TOKEN.
 * No database SDK.
 */
import { randomUUID } from "node:crypto";
import type {
  Business,
  BusinessInput,
  EventInput,
  EventKind,
  EventVia,
  HoursJson,
  RingbackEvent,
  Store,
  StoreStats,
} from "./types";
import {
  parsePipelineBody,
  rowsFromExecuteResult,
  isRecord,
  type PipelineResult,
} from "./turso-parse";

/** A Hrana typed argument for the pipeline API. */
export type TursoArg = { type: "null" } | { type: "integer"; value: number } | { type: "text"; value: string };

interface ExecuteStmt {
  sql: string;
  args?: TursoArg[];
}

interface ExecuteRequest {
  type: "execute";
  stmt: ExecuteStmt;
}

interface CloseRequest {
  type: "close";
}

type PipelineRequest = ExecuteRequest | CloseRequest;

function arg(value: string | number | null): TursoArg {
  if (value === null) return { type: "null" };
  if (typeof value === "number") return { type: "integer", value };
  return { type: "text", value };
}

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS businesses (
    id TEXT PRIMARY KEY,
    phone_to TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    booking_url TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    hours_json TEXT NOT NULL DEFAULT '{}',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    business_id TEXT,
    from_number TEXT,
    payload TEXT NOT NULL DEFAULT '{}',
    via TEXT NOT NULL DEFAULT 'twilio',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at)`,
];

/** libsql://host -> https://host */
export function pipelineUrlFor(databaseUrl: string): string {
  const withProto = databaseUrl.startsWith("libsql://")
    ? databaseUrl.replace(/^libsql:\/\//, "https://")
    : databaseUrl;
  const url = new URL(withProto);
  return `https://${url.host}/v2/pipeline`;
}

export class TursoStore implements Store {
  readonly mode = "turso" as const;
  private readonly pipelineUrl: string;
  private readonly authToken: string;
  private schemaPromise: Promise<void> | null = null;

  constructor(databaseUrl: string, authToken: string) {
    this.pipelineUrl = pipelineUrlFor(databaseUrl);
    this.authToken = authToken;
  }

  private async pipeline(requests: PipelineRequest[]): Promise<PipelineResult[]> {
    let response: Response;
    try {
      response = await fetch(this.pipelineUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ requests }),
      });
    } catch (cause) {
      throw new Error(`Turso request failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Turso HTTP error (status ${response.status}): ${text.slice(0, 500)}`);
    }
    let body: unknown;
    try {
      body = (await response.json()) as unknown;
    } catch {
      throw new Error("Turso returned a non-JSON response");
    }
    return parsePipelineBody(body);
  }

  private async execute(stmt: ExecuteStmt): Promise<Record<string, unknown>[]> {
    const results = await this.pipeline([
      { type: "execute", stmt },
      { type: "close" },
    ]);
    const first = results[0];
    if (!first) throw new Error("Turso pipeline returned no results");
    return rowsFromExecuteResult(first.response);
  }

  /** Idempotent schema creation, memoized per store instance. */
  async ensureSchema(): Promise<void> {
    if (this.schemaPromise === null) {
      const requests: PipelineRequest[] = [
        ...SCHEMA_SQL.map((sql): ExecuteRequest => ({ type: "execute", stmt: { sql } })),
        { type: "close" },
      ];
      this.schemaPromise = this.pipeline(requests).then(() => undefined);
      // Do not memoize failures so a later call can retry.
      this.schemaPromise.catch(() => {
        this.schemaPromise = null;
      });
    }
    await this.schemaPromise;
  }

  private static businessFromRow(row: Record<string, unknown>): Business | null {
    if (typeof row.id !== "string") return null;
    let hours: HoursJson = {};
    if (typeof row.hours_json === "string") {
      try {
        const parsed: unknown = JSON.parse(row.hours_json);
        if (isRecord(parsed)) hours = parsed as HoursJson;
      } catch {
        hours = {};
      }
    }
    return {
      id: row.id,
      phone_to: typeof row.phone_to === "string" ? row.phone_to : "",
      name: typeof row.name === "string" ? row.name : "",
      booking_url: typeof row.booking_url === "string" ? row.booking_url : "",
      timezone: typeof row.timezone === "string" ? row.timezone : "UTC",
      hours_json: hours,
      active: row.active === 1 || row.active === true,
      created_at: typeof row.created_at === "string" ? row.created_at : "",
    };
  }

  private static eventFromRow(row: Record<string, unknown>): RingbackEvent | null {
    if (typeof row.id !== "string") return null;
    let payload: Record<string, unknown> = {};
    if (typeof row.payload === "string") {
      try {
        const parsed: unknown = JSON.parse(row.payload);
        if (isRecord(parsed)) payload = parsed;
      } catch {
        payload = {};
      }
    }
    return {
      id: row.id,
      kind: (typeof row.kind === "string" ? row.kind : "error") as EventKind,
      business_id: typeof row.business_id === "string" ? row.business_id : null,
      from_number: typeof row.from_number === "string" ? row.from_number : null,
      payload,
      via: (row.via === "mock" ? "mock" : "twilio") as EventVia,
      created_at: typeof row.created_at === "string" ? row.created_at : "",
    };
  }

  async findBusinessByPhone(phoneTo: string): Promise<Business | null> {
    const rows = await this.execute({
      sql: "SELECT * FROM businesses WHERE phone_to = ? LIMIT 1",
      args: [arg(phoneTo)],
    });
    const row = rows[0];
    return row ? TursoStore.businessFromRow(row) : null;
  }

  async listBusinesses(): Promise<Business[]> {
    const rows = await this.execute({
      sql: "SELECT * FROM businesses ORDER BY created_at DESC",
    });
    return rows
      .map((row) => TursoStore.businessFromRow(row))
      .filter((business): business is Business => business !== null);
  }

  async insertBusiness(input: BusinessInput): Promise<Business> {
    const business: Business = {
      id: randomUUID(),
      phone_to: input.phone_to,
      name: input.name,
      booking_url: input.booking_url,
      timezone: input.timezone,
      hours_json: input.hours_json,
      active: true,
      created_at: new Date().toISOString(),
    };
    await this.execute({
      sql: `INSERT INTO businesses (id, phone_to, name, booking_url, timezone, hours_json, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        arg(business.id),
        arg(business.phone_to),
        arg(business.name),
        arg(business.booking_url),
        arg(business.timezone),
        arg(JSON.stringify(business.hours_json)),
        arg(1),
        arg(business.created_at),
      ],
    });
    return business;
  }

  async insertEvent(event: EventInput): Promise<RingbackEvent> {
    const stored: RingbackEvent = {
      id: randomUUID(),
      kind: event.kind,
      business_id: event.business_id ?? null,
      from_number: event.from_number ?? null,
      payload: event.payload,
      via: event.via,
      created_at: new Date().toISOString(),
    };
    await this.execute({
      sql: `INSERT INTO events (id, kind, business_id, from_number, payload, via, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        arg(stored.id),
        arg(stored.kind),
        stored.business_id === null ? arg(null) : arg(stored.business_id),
        stored.from_number === null ? arg(null) : arg(stored.from_number),
        arg(JSON.stringify(stored.payload)),
        arg(stored.via),
        arg(stored.created_at),
      ],
    });
    return stored;
  }

  async hasCallMissedEvent(callSid: string): Promise<boolean> {
    const rows = await this.execute({
      sql: "SELECT id FROM events WHERE kind = 'call_missed' AND json_extract(payload, '$.call_sid') = ? LIMIT 1",
      args: [arg(callSid)],
    });
    return rows.length > 0;
  }

  async listEvents(limit: number): Promise<RingbackEvent[]> {
    // rowid tiebreak keeps same-millisecond events in insertion order (newest first).
    const rows = await this.execute({
      sql: "SELECT * FROM events ORDER BY created_at DESC, rowid DESC LIMIT ?",
      args: [arg(limit)],
    });
    return rows
      .map((row) => TursoStore.eventFromRow(row))
      .filter((event): event is RingbackEvent => event !== null);
  }

  async getStats(now: Date): Promise<StoreStats> {
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const allRows = await this.execute({
      sql: "SELECT kind, via, COUNT(*) AS n FROM events GROUP BY kind, via",
    });
    const recentRows = await this.execute({
      sql: "SELECT kind, via, COUNT(*) AS n FROM events WHERE created_at >= ? GROUP BY kind, via",
      args: [arg(cutoff)],
    });

    const empty = (): StoreStats => ({
      callsHandled: 0,
      textsSent: 0,
      textsVia: { twilio: 0, mock: 0 },
      smsInbound: 0,
      last24h: { callsHandled: 0, textsSent: 0, smsInbound: 0 },
    });
    const stats = empty();
    const apply = (rows: Record<string, unknown>[], target: StoreStats | StoreStats["last24h"]): void => {
      for (const row of rows) {
        const kind = typeof row.kind === "string" ? row.kind : "";
        const via = row.via === "mock" ? "mock" : "twilio";
        const n = typeof row.n === "number" ? row.n : Number(row.n ?? 0);
        if (kind === "call_missed") target.callsHandled += n;
        if (kind === "sms_sent") {
          target.textsSent += n;
          if ("textsVia" in target) target.textsVia[via] += n;
        }
        if (kind === "sms_inbound") target.smsInbound += n;
      }
    };
    apply(allRows, stats);
    apply(recentRows, stats.last24h);
    return stats;
  }
}
