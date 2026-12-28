/**
 * Dev fallback store: one JSON object per line in DEV_STORE_PATH
 * (default data/ringback.jsonl). Each line carries a "table" discriminator:
 *   {"table":"businesses", ...business}
 *   {"table":"events", ...event}
 * Reads tolerate blank or malformed lines (skipped). Appends use O_APPEND
 * single writes; this store is for local development only.
 */
import { mkdir, appendFile, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  Business,
  BusinessInput,
  EventInput,
  EventKind,
  EventVia,
  RingbackEvent,
  Store,
  StoreStats,
} from "./types";
import { isRecord } from "./turso-parse";

type JsonlLine = { table: "businesses" | "events" } & Record<string, unknown>;

export class JsonlStore implements Store {
  readonly mode = "jsonl" as const;
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async ensureSchema(): Promise<void> {
    // No schema to create; make sure the parent directory exists so appends work.
    await mkdir(dirname(this.filePath), { recursive: true });
  }

  private async readAll(): Promise<JsonlLine[]> {
    let text: string;
    try {
      text = await readFile(this.filePath, "utf-8");
    } catch {
      return [];
    }
    const lines: JsonlLine[] = [];
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed) && (parsed.table === "businesses" || parsed.table === "events")) {
          lines.push(parsed as JsonlLine);
        }
      } catch {
        // Skip malformed lines.
      }
    }
    return lines;
  }

  private async append(line: JsonlLine): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, `${JSON.stringify(line)}\n`, "utf-8");
  }

  private static businessFromLine(line: JsonlLine): Business | null {
    if (
      typeof line.id !== "string" ||
      typeof line.phone_to !== "string" ||
      typeof line.name !== "string" ||
      typeof line.booking_url !== "string" ||
      typeof line.timezone !== "string" ||
      typeof line.created_at !== "string"
    ) {
      return null;
    }
    const hours: unknown = line.hours_json;
    return {
      id: line.id,
      phone_to: line.phone_to,
      name: line.name,
      booking_url: line.booking_url,
      timezone: line.timezone,
      hours_json: isRecord(hours) ? (hours as Business["hours_json"]) : {},
      active: line.active !== false,
      created_at: line.created_at,
    };
  }

  private static eventFromLine(line: JsonlLine): RingbackEvent | null {
    if (typeof line.id !== "string" || typeof line.created_at !== "string") return null;
    const payload: unknown = line.payload;
    return {
      id: line.id,
      kind: (typeof line.kind === "string" ? line.kind : "error") as EventKind,
      business_id: typeof line.business_id === "string" ? line.business_id : null,
      from_number: typeof line.from_number === "string" ? line.from_number : null,
      payload: isRecord(payload) ? payload : {},
      via: line.via === "mock" ? "mock" : "twilio",
      created_at: line.created_at,
    };
  }

  async findBusinessByPhone(phoneTo: string): Promise<Business | null> {
    const lines = await this.readAll();
    for (const line of lines) {
      if (line.table !== "businesses") continue;
      const business = JsonlStore.businessFromLine(line);
      if (business !== null && business.phone_to === phoneTo) return business;
    }
    return null;
  }

  async listBusinesses(): Promise<Business[]> {
    const lines = await this.readAll();
    const businesses: Business[] = [];
    for (const line of lines) {
      if (line.table !== "businesses") continue;
      const business = JsonlStore.businessFromLine(line);
      if (business !== null) businesses.push(business);
    }
    return businesses.sort((a, b) => b.created_at.localeCompare(a.created_at));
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
    await this.append({ table: "businesses", ...business });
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
    await this.append({ table: "events", ...stored });
    return stored;
  }

  async hasCallMissedEvent(callSid: string): Promise<boolean> {
    const lines = await this.readAll();
    for (const line of lines) {
      if (line.table !== "events" || line.kind !== "call_missed") continue;
      const payload: unknown = line.payload;
      if (isRecord(payload) && payload.call_sid === callSid) return true;
    }
    return false;
  }

  async listEvents(limit: number): Promise<RingbackEvent[]> {
    const lines = await this.readAll();
    const events: Array<{ event: RingbackEvent; index: number }> = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (line === undefined || line.table !== "events") continue;
      const event = JsonlStore.eventFromLine(line);
      if (event !== null) events.push({ event, index });
    }
    // Newest first; insertion order (the line index) breaks same-timestamp ties.
    return events
      .sort(
        (a, b) =>
          b.event.created_at.localeCompare(a.event.created_at) || b.index - a.index
      )
      .slice(0, limit)
      .map((entry) => entry.event);
  }

  async getStats(now: Date): Promise<StoreStats> {
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const lines = await this.readAll();
    const stats: StoreStats = {
      callsHandled: 0,
      textsSent: 0,
      textsVia: { twilio: 0, mock: 0 },
      smsInbound: 0,
      last24h: { callsHandled: 0, textsSent: 0, smsInbound: 0 },
    };
    for (const line of lines) {
      if (line.table !== "events") continue;
      const created = typeof line.created_at === "string" ? line.created_at : "";
      const recent = created >= cutoff && created <= now.toISOString();
      const via: EventVia = line.via === "mock" ? "mock" : "twilio";
      const kind = typeof line.kind === "string" ? line.kind : "";
      if (kind === "call_missed") {
        stats.callsHandled += 1;
        if (recent) stats.last24h.callsHandled += 1;
      } else if (kind === "sms_sent") {
        stats.textsSent += 1;
        stats.textsVia[via] += 1;
        if (recent) stats.last24h.textsSent += 1;
      } else if (kind === "sms_inbound") {
        stats.smsInbound += 1;
        if (recent) stats.last24h.smsInbound += 1;
      }
    }
    return stats;
  }
}
