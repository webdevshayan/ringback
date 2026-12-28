import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getConfig } from "@/lib/config";
import { createStore } from "@/lib/store";
import { JsonlStore } from "@/lib/store-jsonl";
import { TursoStore } from "@/lib/turso";

const ENV_KEYS = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "DEFAULT_BOOKING_URL",
  "TURSO_DATABASE_URL",
  "TURSO_AUTH_TOKEN",
  "DEV_STORE_PATH",
] as const;

let savedEnv: Record<string, string | undefined> = {};

function setEnv(key: (typeof ENV_KEYS)[number], value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    setEnv(key, undefined);
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    setEnv(key, savedEnv[key]);
  }
});

describe("getConfig modes", () => {
  it("is mock + jsonl when nothing is configured (zero secrets)", () => {
    const config = getConfig();
    expect(config.smsMode).toBe("mock");
    expect(config.storeMode).toBe("jsonl");
    expect(config.devStorePath).toBe("data/ringback.jsonl");
    expect(config.defaultBookingUrl).toBe("https://example.com/book");
  });

  it("is live + turso when all credentials are set", () => {
    setEnv("TWILIO_ACCOUNT_SID", "ACtest");
    setEnv("TWILIO_AUTH_TOKEN", "tok");
    setEnv("TWILIO_FROM_NUMBER", "+15551230000");
    setEnv("TURSO_DATABASE_URL", "libsql://db.turso.io");
    setEnv("TURSO_AUTH_TOKEN", "turso-tok");
    const config = getConfig();
    expect(config.smsMode).toBe("live");
    expect(config.storeMode).toBe("turso");
    expect(config.twilioAccountSid).toBe("ACtest");
    expect(config.twilioAuthToken).toBe("tok");
    expect(config.twilioFromNumber).toBe("+15551230000");
  });

  it("falls back to mock when only some Twilio credentials are set", () => {
    setEnv("TWILIO_ACCOUNT_SID", "ACtest");
    expect(getConfig().smsMode).toBe("mock");

    setEnv("TWILIO_AUTH_TOKEN", "tok");
    expect(getConfig().smsMode).toBe("mock");

    setEnv("TWILIO_FROM_NUMBER", "+15551230000");
    expect(getConfig().smsMode).toBe("live");
  });

  it("falls back to jsonl when Turso is only half configured", () => {
    setEnv("TURSO_DATABASE_URL", "libsql://db.turso.io");
    expect(getConfig().storeMode).toBe("jsonl");
    setEnv("TURSO_AUTH_TOKEN", "turso-tok");
    expect(getConfig().storeMode).toBe("turso");
  });

  it("honors DEFAULT_BOOKING_URL and DEV_STORE_PATH overrides", () => {
    setEnv("DEFAULT_BOOKING_URL", "https://book.example/page");
    setEnv("DEV_STORE_PATH", "/tmp/custom.jsonl");
    const config = getConfig();
    expect(config.defaultBookingUrl).toBe("https://book.example/page");
    expect(config.devStorePath).toBe("/tmp/custom.jsonl");
  });

  it("treats whitespace-only env values as unset", () => {
    setEnv("TWILIO_ACCOUNT_SID", "   ");
    setEnv("TURSO_DATABASE_URL", "  ");
    const config = getConfig();
    expect(config.smsMode).toBe("mock");
    expect(config.storeMode).toBe("jsonl");
    expect(config.twilioAccountSid).toBeNull();
  });
});

describe("createStore", () => {
  it("returns a TursoStore in turso mode and a JsonlStore otherwise", () => {
    const config = getConfig();
    config.storeMode = "turso";
    config.tursoDatabaseUrl = "libsql://db.turso.io";
    config.tursoAuthToken = "tok";
    expect(createStore(config)).toBeInstanceOf(TursoStore);

    config.storeMode = "jsonl";
    config.tursoDatabaseUrl = null;
    config.tursoAuthToken = null;
    expect(createStore(config)).toBeInstanceOf(JsonlStore);
  });
});
