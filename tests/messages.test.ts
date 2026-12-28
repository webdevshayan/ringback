import { describe, expect, it } from "vitest";
import { buildBookingReplyMessage, buildMissedCallMessage, formatHours } from "@/lib/messages";
import type { HoursJson } from "@/lib/types";

const business = {
  name: "Glow Clinic",
  booking_url: "https://glow.example/book",
  timezone: "Asia/Karachi",
  hours_json: {
    mon: { open: "09:00", close: "17:00" },
    tue: { open: "09:00", close: "17:00" },
    wed: { open: "09:00", close: "17:00" },
    thu: { open: "09:00", close: "17:00" },
    fri: { open: "09:00", close: "17:00" },
  } satisfies HoursJson,
};

describe("formatHours", () => {
  it("groups consecutive days with identical windows", () => {
    expect(formatHours(business.hours_json)).toBe("Mon-Fri 09:00-17:00");
  });

  it("lists non-adjacent and differing windows separately", () => {
    const hours: HoursJson = {
      mon: { open: "09:00", close: "17:00" },
      tue: null,
      wed: { open: "09:00", close: "17:00" },
      thu: { open: "22:00", close: "02:00" },
    };
    expect(formatHours(hours)).toBe("Mon 09:00-17:00, Wed 09:00-17:00, Thu 22:00-02:00");
  });

  it("returns an empty string when there are no open days", () => {
    expect(formatHours({ mon: null, sun: null })).toBe("");
    expect(formatHours({})).toBe("");
  });
});

describe("buildMissedCallMessage", () => {
  it("uses the in-hours message inside opening hours", () => {
    // 2026-01-15T10:00Z = Thursday 15:00 PKT.
    const result = buildMissedCallMessage(business, new Date("2026-01-15T10:00:00Z"));
    expect(result.variant).toBe("in_hours");
    expect(result.body).toBe(
      "Sorry we missed your call — Glow Clinic here. Reply BOOK or tap: https://glow.example/book"
    );
  });

  it("uses the after-hours message with opening hours outside them", () => {
    // 2026-01-15T20:00Z = Friday 01:00 PKT.
    const result = buildMissedCallMessage(business, new Date("2026-01-15T20:00:00Z"));
    expect(result.variant).toBe("after_hours");
    expect(result.body).toBe(
      "We're closed — open Mon-Fri 09:00-17:00. Book anytime: https://glow.example/book"
    );
  });

  it("uses the after-hours message on a fully closed day", () => {
    // 2026-01-17T12:00Z = Saturday 17:00 PKT, Saturday is closed.
    const result = buildMissedCallMessage(business, new Date("2026-01-17T12:00:00Z"));
    expect(result.variant).toBe("after_hours");
    expect(result.body).toBe(
      "We're closed — open Mon-Fri 09:00-17:00. Book anytime: https://glow.example/book"
    );
  });

  it("interpolates a different business name and booking url", () => {
    const result = buildMissedCallMessage(
      {
        name: "Lahore Medspa & Cleaners",
        booking_url: "https://book.example.com/lahore?src=sms",
        timezone: "UTC",
        hours_json: {},
      },
      new Date("2026-01-01T12:00:00Z")
    );
    expect(result.body).toBe("We're closed. Book anytime: https://book.example.com/lahore?src=sms");
  });

  it("drops the hours clause when hours_json has no open days at all", () => {
    const result = buildMissedCallMessage(
      { ...business, hours_json: {} },
      new Date("2026-01-15T10:00:00Z")
    );
    expect(result.variant).toBe("after_hours");
    expect(result.body).toBe("We're closed. Book anytime: https://glow.example/book");
  });
});

describe("buildBookingReplyMessage", () => {
  it("interpolates the business name and booking url", () => {
    expect(buildBookingReplyMessage({ name: "Glow Clinic", booking_url: "https://glow.example/book" })).toBe(
      "Book online — Glow Clinic: https://glow.example/book"
    );
  });
});
