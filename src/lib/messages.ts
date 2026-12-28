/**
 * SMS message templating. Kept as pure functions so tests can pin the exact copy.
 */
import { DAY_KEYS, type DayHours, type HoursJson } from "./types";
import { isOpenNow } from "./hours";

export type MessageVariant = "in_hours" | "after_hours";

export interface MissedCallMessage {
  variant: MessageVariant;
  body: string;
}

function windowEquals(a: DayHours, b: DayHours): boolean {
  return a.open === b.open && a.close === b.close;
}

function labelForGroup(firstIndex: number, lastIndex: number): string {
  if (firstIndex === lastIndex) return dayLabel(DAY_KEYS[firstIndex] as string);
  return `${dayLabel(DAY_KEYS[firstIndex] as string)}-${dayLabel(DAY_KEYS[lastIndex] as string)}`;
}

function dayLabel(key: string): string {
  switch (key) {
    case "mon":
      return "Mon";
    case "tue":
      return "Tue";
    case "wed":
      return "Wed";
    case "thu":
      return "Thu";
    case "fri":
      return "Fri";
    case "sat":
      return "Sat";
    case "sun":
      return "Sun";
    default:
      return key;
  }
}

/**
 * Compact human-readable hours summary, e.g. "Mon-Fri 09:00-17:00, Sat 10:00-14:00".
 * Consecutive days with identical windows are grouped. Overnight windows are shown
 * as written ("Thu 22:00-02:00"). Returns "" when there are no open days.
 */
export function formatHours(hours: HoursJson): string {
  const groups: string[] = [];
  let index = 0;
  while (index < DAY_KEYS.length) {
    const key = DAY_KEYS[index] as keyof HoursJson;
    const window = hours[key];
    if (!window) {
      index += 1;
      continue;
    }
    let lastIndex = index;
    while (lastIndex + 1 < DAY_KEYS.length) {
      const nextKey = DAY_KEYS[lastIndex + 1] as keyof HoursJson;
      const nextWindow = hours[nextKey];
      if (!nextWindow || !windowEquals(nextWindow, window)) break;
      lastIndex += 1;
    }
    groups.push(`${labelForGroup(index, lastIndex)} ${window.open}-${window.close}`);
    index = lastIndex + 1;
  }
  return groups.join(", ");
}

/**
 * The missed-call text. In hours: "Sorry we missed your call — {business} here.
 * Reply BOOK or tap: {booking_url}". Outside business hours (or on a closed day):
 * "We're closed — open {hours}. Book anytime: {booking_url}".
 */
export function buildMissedCallMessage(
  business: {
    name: string;
    booking_url: string;
    hours_json: HoursJson;
    timezone: string;
  },
  now: Date = new Date()
): MissedCallMessage {
  if (isOpenNow(business.hours_json, business.timezone, now)) {
    return {
      variant: "in_hours",
      body: `Sorry we missed your call — ${business.name} here. Reply BOOK or tap: ${business.booking_url}`,
    };
  }
  const hoursText = formatHours(business.hours_json);
  if (hoursText.length === 0) {
    // No open days at all in hours_json.
    return {
      variant: "after_hours",
      body: `We're closed. Book anytime: ${business.booking_url}`,
    };
  }
  return {
    variant: "after_hours",
    body: `We're closed — open ${hoursText}. Book anytime: ${business.booking_url}`,
  };
}

/** Reply when a customer texts BOOK / appointment / schedule. */
export function buildBookingReplyMessage(business: { name: string; booking_url: string }): string {
  return `Book online — ${business.name}: ${business.booking_url}`;
}
