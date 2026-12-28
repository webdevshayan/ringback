import { describe, expect, it } from "vitest";
import { isOpenNow, localTimeIn } from "@/lib/hours";
import type { DayKey, HoursJson } from "@/lib/types";

const weekdays: HoursJson = {
  mon: { open: "09:00", close: "17:00" },
  tue: { open: "09:00", close: "17:00" },
  wed: { open: "09:00", close: "17:00" },
  thu: { open: "09:00", close: "17:00" },
  fri: { open: "09:00", close: "17:00" },
  sat: null,
  sun: null,
};

describe("localTimeIn", () => {
  it("maps a UTC instant to the local wall clock in Asia/Karachi (UTC+5, no DST)", () => {
    const local = localTimeIn("Asia/Karachi", new Date("2026-01-15T10:00:00Z"));
    expect(local).toEqual({ day: "thu", hour: 15, minute: 0 });
  });

  it("shows the same UTC instant shifting across the US DST change", () => {
    // 2026-03-08 is the US spring-forward date: 06:30Z is still EST (01:30), 08:30Z is EDT (04:30).
    expect(localTimeIn("America/New_York", new Date("2026-03-08T06:30:00Z")).hour).toBe(1);
    expect(localTimeIn("America/New_York", new Date("2026-03-08T08:30:00Z")).hour).toBe(4);
    expect(localTimeIn("America/New_York", new Date("2026-03-08T06:30:00Z")).day).toBe<DayKey>("sun");
  });

  it("throws on an invalid timezone instead of silently falling back", () => {
    expect(() => localTimeIn("Mars/Olympus", new Date())).toThrow(/Invalid IANA timezone/);
  });
});

describe("isOpenNow across timezones", () => {
  it("is open mid-afternoon in Karachi", () => {
    // 2026-01-15T10:00Z = Thursday 15:00 PKT.
    expect(isOpenNow(weekdays, "Asia/Karachi", new Date("2026-01-15T10:00:00Z"))).toBe(true);
  });

  it("is closed before opening in Karachi", () => {
    // 2026-01-15T15:00Z = Thursday 20:00 PKT.
    expect(isOpenNow(weekdays, "Asia/Karachi", new Date("2026-01-15T15:00:00Z"))).toBe(false);
  });

  it("the same UTC hour is closed in winter New York but open in summer New York (DST)", () => {
    // 13:00Z = 08:00 EST (closed) on Jan 15, but 09:00 EDT (open) on Jul 15.
    expect(isOpenNow(weekdays, "America/New_York", new Date("2026-01-15T13:00:00Z"))).toBe(false);
    expect(isOpenNow(weekdays, "America/New_York", new Date("2026-07-15T13:00:00Z"))).toBe(true);
  });

  it("opens exactly at the local opening hour", () => {
    // 2026-01-16T04:00Z = Friday 09:00 PKT.
    expect(isOpenNow(weekdays, "Asia/Karachi", new Date("2026-01-16T04:00:00Z"))).toBe(true);
    // One minute earlier it is closed.
    expect(isOpenNow(weekdays, "Asia/Karachi", new Date("2026-01-16T03:59:00Z"))).toBe(false);
  });

  it("is closed on a null day", () => {
    // 2026-01-17T12:00Z = Saturday 17:00 PKT, Saturday is null.
    expect(isOpenNow(weekdays, "Asia/Karachi", new Date("2026-01-17T12:00:00Z"))).toBe(false);
  });
});

describe("isOpenNow overnight windows", () => {
  const overnight: HoursJson = {
    ...weekdays,
    wed: { open: "22:00", close: "02:00" },
    thu: { open: "22:00", close: "02:00" },
  };

  it("is open during the evening part of an overnight window", () => {
    // 2026-01-15T17:30Z = Thursday 22:30 PKT (Thursday window 22:00-02:00).
    expect(isOpenNow(overnight, "Asia/Karachi", new Date("2026-01-15T17:30:00Z"))).toBe(true);
  });

  it("is closed in the evening before an overnight window starts", () => {
    // 2026-01-15T15:00Z = Thursday 20:00 PKT.
    expect(isOpenNow(overnight, "Asia/Karachi", new Date("2026-01-15T15:00:00Z"))).toBe(false);
  });

  it("is open after midnight as spillover from yesterday's window", () => {
    // 2026-01-15T19:30Z = Friday 00:30 PKT — inside Thursday's 22:00-02:00 window.
    expect(isOpenNow(overnight, "Asia/Karachi", new Date("2026-01-15T19:30:00Z"))).toBe(true);
  });

  it("spillover respects the window end", () => {
    // 2026-01-15T21:30Z = Friday 02:30 PKT — Thursday's window ended at 02:00,
    // and Friday's own window (09:00-17:00) has not started: closed.
    expect(isOpenNow(overnight, "Asia/Karachi", new Date("2026-01-15T21:30:00Z"))).toBe(false);
    // 2026-01-16T03:00Z = Friday 08:00 PKT — still closed.
    expect(isOpenNow(overnight, "Asia/Karachi", new Date("2026-01-16T03:00:00Z"))).toBe(false);
    // 2026-01-16T05:00Z = Friday 10:00 PKT — open because of Friday's window.
    expect(isOpenNow(overnight, "Asia/Karachi", new Date("2026-01-16T05:00:00Z"))).toBe(true);
  });

  it("missing keys count as closed", () => {
    expect(isOpenNow({}, "UTC", new Date("2026-01-15T10:00:00Z"))).toBe(false);
  });

  it("a zero-length window is never open", () => {
    const zero: HoursJson = { mon: { open: "09:00", close: "09:00" } };
    expect(isOpenNow(zero, "UTC", new Date("2026-01-12T09:30:00Z"))).toBe(false);
  });
});
