import { describe, expect, it } from "vitest";
import { detectSpam } from "../src/spam";

const clean = {
  "Full Name": "Jane Doe",
  Email: "jane@example.com",
  "Contact Number": "0821234567",
  "Treatment Goals": "I want to stop drinking and rebuild my relationships.",
  "Medical History Details": "Asthma as a child, nothing since.",
  "Cardiac Details": "",
  Agreement: "I agree to the declaration above",
};

describe("detectSpam", () => {
  it("returns null for a normal submission", () => {
    expect(detectSpam(clean)).toBeNull();
  });

  it("flags a filled honeypot field", () => {
    expect(detectSpam({ ...clean, botcheck: "bot" })).toBe("honeypot");
  });

  it("flags an http(s) URL in any field", () => {
    expect(
      detectSpam({ ...clean, Occupation: "see https://example.com/deal" })
    ).toBe("link");
  });

  it("flags anchor or bbcode link markup", () => {
    expect(detectSpam({ ...clean, Message: '<a href="x">buy</a>' })).toBe("link");
    expect(detectSpam({ ...clean, Message: "[url=x]buy[/url]" })).toBe("link");
  });

  it("flags a bare www. domain", () => {
    expect(detectSpam({ ...clean, Message: "visit www.example.com now" })).toBe(
      "link"
    );
  });

  it("flags the same long text pasted into three or more fields", () => {
    const blurb = "Another essential reason to switch to solar power is savings.";
    expect(
      detectSpam({
        ...clean,
        "Treatment Goals": blurb,
        "Medical History Details": blurb,
        "Cardiac Details": blurb,
      })
    ).toBe("repeated-text");
  });

  it("does not flag short values that legitimately repeat", () => {
    expect(
      detectSpam({
        ...clean,
        "Use Alcohol": "No",
        "Use Cannabis": "No",
        "Use Cocaine": "No",
        "Full Name": "Jane Doe",
        "Signature Name": "Jane Doe",
        "Emergency Contact Name": "Jane Doe",
      })
    ).toBeNull();
  });

  it("does not treat an email address as a link", () => {
    expect(detectSpam({ ...clean, Email: "someone@www.example.com" })).toBeNull();
  });
});
