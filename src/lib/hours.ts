/**
 * Business-hours logic, evaluated in the business's IANA timezone using only
 * Intl.DateTimeFormat (no date libraries). DST is handled by Intl itself, since
 * a given IANA zone maps each UTC instant to the correct local wall clock.
 */
import { DAY_KEYS, type DayKey, type HoursJson } from "./types";

/** "HH:MM" -> minutes since midnight. Returns null for malformed input. */
export function parseHHMM(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (match === null) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/** Local weekday ("Mon".."Sun"), hour (0-23) and minute (0-59) for an instant in a timezone. */
export function localTimeIn(
  timeZone: string,
  instant: Date
): { day: DayKey; hour: number; minute: number } {
  // Intl maps invalid time zones to UTC in some runtimes, so validate explicitly.
  if (!isValidTimeZone(timeZone)) {
    throw new Error(`Invalid IANA timezone: ${timeZone}`);
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = formatter.formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes): string => {
    const part = parts.find((p) => p.type === type);
    if (!part) throw new Error(`Intl.DateTimeFormat missing part "${type}"`);
    return part.value;
  };
  const weekdayMap: Record<string, DayKey> = {
    Mon: "mon",
    Tue: "tue",
    Wed: "wed",
    Thu: "thu",
    Fri: "fri",
    Sat: "sat",
    Sun: "sun",
  };
  const weekday = weekdayMap[get("weekday")];
  if (!weekday) throw new Error(`Unrecognized weekday: ${get("weekday")}`);
  return {
    day: weekday,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function windowContains(window: { open: string; close: string }, minutes: number): boolean {
  const open = parseHHMM(window.open);
  const close = parseHHMM(window.close);
  if (open === null || close === null) return false;
  if (close > open) {
    // Same-day window, e.g. 09:00-17:00.
    return minutes >= open && minutes < close;
  }
  if (close < open) {
    // Overnight window, e.g. 22:00-02:00.
    return minutes >= open || minutes < close;
  }
  // open === close: zero-length window.
  return false;
}

function previousDay(day: DayKey): DayKey {
  const index = DAY_KEYS.indexOf(day);
  return DAY_KEYS[(index - 1 + DAY_KEYS.length) % DAY_KEYS.length] as DayKey;
}

/**
 * Is the business open at `instant` (defaults to now) in its timezone?
 * A missing key or null in hours_json means closed. Overnight windows spill
 * into the next day: "open" at 01:00 if yesterday was 22:00-02:00.
 */
export function isOpenNow(hours: HoursJson, timeZone: string, instant: Date = new Date()): boolean {
  const local = localTimeIn(timeZone, instant);
  const minutes = local.hour * 60 + local.minute;

  const today = hours[local.day];
  if (today && windowContains(today, minutes)) return true;

  // Spillover from yesterday's overnight window (close earlier than open).
  const yesterday = hours[previousDay(local.day)];
  if (yesterday) {
    const close = parseHHMM(yesterday.close);
    const open = parseHHMM(yesterday.open);
    if (close !== null && open !== null && close < open && minutes < close) return true;
  }
  return false;
}
