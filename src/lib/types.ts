/**
 * Core domain types shared by stores, routes, and the UI.
 */

/** Weekday keys used inside hours_json, Monday through Sunday. */
export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export type DayKey = (typeof DAY_KEYS)[number];

/** One day's opening window. Times are "HH:MM" local wall-clock in the business timezone. */
export interface DayHours {
  /** Opening time "HH:MM". */
  open: string;
  /** Closing time "HH:MM". May be earlier than `open`, meaning the window crosses midnight. */
  close: string;
}

/**
 * Weekly hours: null (or a missing key) means the business is closed that day.
 */
export type HoursJson = Partial<Record<DayKey, DayHours | null>>;

export interface Business {
  id: string;
  /** E.164 number Twilio calls arrive on; the multi-tenant lookup key. */
  phone_to: string;
  name: string;
  booking_url: string;
  /** IANA timezone, e.g. "Asia/Karachi". */
  timezone: string;
  hours_json: HoursJson;
  active: boolean;
  created_at: string;
}

export interface BusinessInput {
  phone_to: string;
  name: string;
  booking_url: string;
  timezone: string;
  hours_json: HoursJson;
}

export type EventKind = "call_missed" | "sms_sent" | "sms_inbound" | "error";

export type EventVia = "twilio" | "mock";

export interface RingbackEvent {
  id: string;
  kind: EventKind;
  business_id: string | null;
  from_number: string | null;
  /** JSON-encoded payload. */
  payload: Record<string, unknown>;
  via: EventVia;
  created_at: string;
}

export interface EventInput {
  kind: EventKind;
  business_id?: string | null;
  from_number?: string | null;
  payload: Record<string, unknown>;
  via: EventVia;
}

export interface StoreStats {
  callsHandled: number;
  textsSent: number;
  textsVia: { twilio: number; mock: number };
  smsInbound: number;
  last24h: {
    callsHandled: number;
    textsSent: number;
    smsInbound: number;
  };
}

/**
 * Storage backend. Turso (HTTP v2 pipeline) in production, JSONL file in dev.
 */
export interface Store {
  /** "turso" or "jsonl" — the UI shows a banner when the jsonl fallback is active. */
  readonly mode: "turso" | "jsonl";
  /** Idempotent table creation. Cheap; memoized inside implementations. */
  ensureSchema(): Promise<void>;
  findBusinessByPhone(phoneTo: string): Promise<Business | null>;
  listBusinesses(): Promise<Business[]>;
  insertBusiness(input: BusinessInput): Promise<Business>;
  insertEvent(event: EventInput): Promise<RingbackEvent>;
  /** True when a `call_missed` event with this call_sid was already logged (webhook dedupe). */
  hasCallMissedEvent(callSid: string): Promise<boolean>;
  listEvents(limit: number): Promise<RingbackEvent[]>;
  getStats(now: Date): Promise<StoreStats>;
}
