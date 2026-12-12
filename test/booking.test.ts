import { describe, expect, it } from "vitest";
import {
  bookingKeys,
  isBookingForm,
  slotInstant,
  validateBooking,
  validateSlot,
} from "../src/booking";

// 2026-10-12 is a Monday. 08:00 SAST = 06:00 UTC.
const NOW = new Date("2026-10-12T06:00:00Z");

describe("bookingKeys / isBookingForm", () => {
  it("parses a comma list, trimming blanks", () => {
    const env = { BOOKING_ACCESS_KEYS: " a , b,,c " };
    expect([...bookingKeys(env)]).toEqual(["a", "b", "c"]);
    expect(isBookingForm(env, "b")).toBe(true);
    expect(isBookingForm(env, "z")).toBe(false);
  });
  it("treats a missing or empty var as no booking forms", () => {
    expect(isBookingForm({}, "a")).toBe(false);
    expect(isBookingForm({ BOOKING_ACCESS_KEYS: "" }, "")).toBe(false);
  });
});

describe("slotInstant", () => {
  it("converts SAST wall time to the UTC instant", () => {
    expect(slotInstant("2026-10-14", "10:30")!.toISOString()).toBe("2026-10-14T08:30:00.000Z");
  });
  it("rejects impossible dates and bad formats", () => {
    expect(slotInstant("2026-02-30", "10:00")).toBeNull();
    expect(slotInstant("2026-10-14", "9:00")).toBeNull();
    expect(slotInstant("14/10/2026", "10:00")).toBeNull();
    expect(slotInstant("2026-10-14", "24:00")).toBeNull();
  });
});

describe("validateSlot", () => {
  it("accepts a weekday half-hour slot inside hours, 2h+ ahead", () => {
    expect(validateSlot("2026-10-12", "10:00", NOW)).toBeNull(); // exactly 2h ahead
    expect(validateSlot("2026-10-14", "09:00", NOW)).toBeNull();
    expect(validateSlot("2026-10-14", "19:30", NOW)).toBeNull();
  });
  it("rejects weekends", () => {
    expect(validateSlot("2026-10-17", "10:00", NOW)).toMatch(/weekdays/i); // Saturday
    expect(validateSlot("2026-10-18", "10:00", NOW)).toMatch(/weekdays/i); // Sunday
  });
  it("rejects times outside 09:00-19:30 or off the half hour", () => {
    expect(validateSlot("2026-10-14", "08:30", NOW)).toMatch(/hours/i);
    expect(validateSlot("2026-10-14", "20:00", NOW)).toMatch(/hours/i);
    expect(validateSlot("2026-10-14", "10:15", NOW)).toMatch(/hours/i);
  });
  it("rejects slots under 2 hours away, in the past, or over 31 days ahead", () => {
    expect(validateSlot("2026-10-12", "09:30", NOW)).toMatch(/soon/i);
    expect(validateSlot("2026-10-09", "10:00", NOW)).toMatch(/soon/i);
    expect(validateSlot("2026-11-16", "10:00", NOW)).toMatch(/far/i);
  });
  it("rejects missing values", () => {
    expect(validateSlot(undefined, "10:00", NOW)).toMatch(/invalid/i);
    expect(validateSlot("2026-10-14", undefined, NOW)).toMatch(/invalid/i);
  });
});

describe("validateBooking", () => {
  const good = { date: "2026-10-14", time: "10:30", name: "Thandi", email: "t@example.com", phone: "082 123 4567" };
  it("accepts a complete booking", () => {
    expect(validateBooking(good, NOW)).toBeNull();
  });
  it("requires name, a valid email and a phone number", () => {
    expect(validateBooking({ ...good, name: "  " }, NOW)).toMatch(/name/i);
    expect(validateBooking({ ...good, email: "t@g" }, NOW)).toMatch(/email/i);
    expect(validateBooking({ ...good, phone: "12" }, NOW)).toMatch(/phone/i);
  });
  it("reports slot problems first", () => {
    expect(validateBooking({ ...good, time: "07:00" }, NOW)).toMatch(/hours/i);
  });
});
