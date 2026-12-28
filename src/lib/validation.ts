/**
 * Hand-rolled request validation (no validator dependency). All functions throw
 * ValidationError with a human-readable message; routes map that to 400.
 */
import { DAY_KEYS, type DayHours, type HoursJson } from "./types";
import { isValidTimeZone, parseHHMM } from "./hours";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

/**
 * Normalize a phone number to E.164 (+ followed by 8-15 digits, first digit 1-9).
 * Strips spaces, dashes, dots and parentheses before checking.
 * Returns the normalized number, or null if it is not valid E.164.
 */
export function normalizePhone(input: string): string | null {
  const cleaned = input.trim().replace(/[\s\-().]/g, "");
  if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) return null;
  return cleaned;
}

export function requirePhone(input: unknown, field: string): string {
  if (typeof input !== "string") {
    throw new ValidationError(`${field} must be a string in E.164 format (e.g. +15551230000)`);
  }
  const normalized = normalizePhone(input);
  if (normalized === null) {
    throw new ValidationError(`${field} must be a valid E.164 number (e.g. +15551230000)`);
  }
  return normalized;
}

export function requireString(input: unknown, field: string, maxLength: number): string {
  if (typeof input !== "string" || input.trim().length === 0) {
    throw new ValidationError(`${field} must be a non-empty string`);
  }
  const trimmed = input.trim();
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

/** Validate an http(s) URL and return it (string form). */
export function requireHttpUrl(input: unknown, field: string): string {
  if (typeof input !== "string" || input.trim().length === 0) {
    throw new ValidationError(`${field} must be a non-empty http(s) URL`);
  }
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new ValidationError(`${field} must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ValidationError(`${field} must be an http(s) URL`);
  }
  return parsed.toString();
}

export function requireTimeZone(input: unknown, field: string): string {
  if (typeof input !== "string" || input.trim().length === 0) {
    throw new ValidationError(`${field} must be an IANA timezone (e.g. Asia/Karachi)`);
  }
  const trimmed = input.trim();
  if (!isValidTimeZone(trimmed)) {
    throw new ValidationError(`${field} is not a valid IANA timezone: ${trimmed}`);
  }
  return trimmed;
}

function validateDayHours(input: unknown, day: string): DayHours {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValidationError(`hours_json.${day} must be null or {open, close}`);
  }
  const record = input as Record<string, unknown>;
  for (const field of ["open", "close"] as const) {
    if (typeof record[field] !== "string") {
      throw new ValidationError(`hours_json.${day}.${field} must be an "HH:MM" string`);
    }
    if (parseHHMM(record[field] as string) === null) {
      throw new ValidationError(
        `hours_json.${day}.${field} must be "HH:MM" with hours 00-23 and minutes 00-59`
      );
    }
  }
  return { open: record.open as string, close: record.close as string };
}

/**
 * Validate hours_json: an object whose keys are a subset of mon..sun; each value
 * is null (closed) or {open, close} with "HH:MM" times. Missing keys are treated
 * as closed. Returns the same structure (no invented defaults).
 */
export function validateHoursJson(input: unknown, field: string): HoursJson {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValidationError(`${field} must be an object keyed by mon..sun`);
  }
  const record = input as Record<string, unknown>;
  const result: HoursJson = {};
  for (const [key, value] of Object.entries(record)) {
    if (!(DAY_KEYS as readonly string[]).includes(key)) {
      throw new ValidationError(`${field} has unknown day "${key}" (expected mon..sun)`);
    }
    result[key as keyof HoursJson] = value === null ? null : validateDayHours(value, key);
  }
  return result;
}
