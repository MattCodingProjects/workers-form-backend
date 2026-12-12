import { describe, expect, it } from "vitest";
import { buildSubject } from "../src/email";

describe("buildSubject", () => {
  it("uses the posted subject when present", () => {
    expect(buildSubject("Keelson bookings", { subject: "Call booked: Wed 14 Oct 10:30, Joubert Plumbing" }, true))
      .toBe("Call booked: Wed 14 Oct 10:30, Joubert Plumbing");
  });
  it("falls back to the form name", () => {
    expect(buildSubject("Contact", {}, true)).toBe("New submission: Contact");
    expect(buildSubject("Contact", { subject: "   " }, true)).toBe("New submission: Contact");
  });
  it("strips line breaks and caps the length", () => {
    expect(buildSubject("C", { subject: "a\r\nb" }, true)).toBe("a b");
    expect(buildSubject("C", { subject: "x".repeat(300) }, true)).toHaveLength(150);
  });
  it("ignores the posted subject for non-booking forms", () => {
    expect(buildSubject("Journey Application", { subject: "New Journey Application from Acme Dental Website" }, false))
      .toBe("New submission: Journey Application");
  });
});
