import { SELF, env, fetchMock } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildGreylineEnquiry, buildPartnerLead } from "../src/crm";
import { seedUser } from "./helpers";

async function seedFormWithKey(accessKey: string): Promise<void> {
  const userId = await seedUser(`u${crypto.randomUUID()}@example.com`, "pw");
  await env.DB.prepare(
    "INSERT INTO forms (user_id, name, access_key, notify_email) VALUES (?, 'Contact', ?, 'owner@example.com')"
  )
    .bind(userId, accessKey)
    .run();
}

type Captured = { headers: Record<string, string>; body: string };

/** Registers a one-shot interceptor that records the request it matched. */
function capture(origin: string, path: string, status = 200): Captured {
  const got: Captured = { headers: {}, body: "" };
  fetchMock
    .get(origin)
    .intercept({
      path,
      method: "POST",
      headers: (h) => {
        got.headers = h as Record<string, string>;
        return true;
      },
      body: (b) => {
        got.body = b;
        return true;
      },
    })
    .reply(status, status === 200 ? "ok" : "boom");
  return got;
}

/** CRM forwards run in waitUntil, which may finish after the response. */
async function waitFor(pred: () => boolean, ms = 1000): Promise<void> {
  const end = Date.now() + ms;
  while (!pred() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
}

async function submit(fields: Record<string, string>) {
  return SELF.fetch("http://test.local/api/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fields),
  });
}

describe("buildGreylineEnquiry", () => {
  it("maps and validates the web fields", () => {
    expect(
      buildGreylineEnquiry({
        firstName: "Jane",
        lastName: "Doe",
        email: "jane@example.com",
        phone: "+27 82 123 4567",
        company: "Acme",
        teamSize: "10-50",
        campaign: "spring",
        gclid: "x".repeat(300),
        industry: "Retail",
        message: "Hi",
        source: "google",
      })
    ).toEqual({
      name: "Jane Doe",
      message: "Hi\nIndustry: Retail",
      source: "google",
      email: "jane@example.com",
      phone: "+27 82 123 4567",
      company: "Acme",
      teamSize: "10-50",
      campaign: "spring",
      gclid: "x".repeat(255),
    });
  });

  it("falls back on defaults and drops invalid email/phone", () => {
    expect(
      buildGreylineEnquiry({ email: "nope", phone: "12", source: "evil" })
    ).toEqual({
      name: "Website enquiry",
      message: "(no message)",
      source: "website",
    });
  });
});

describe("buildPartnerLead", () => {
  it("maps fields and prefers enquiry over message", () => {
    expect(
      buildPartnerLead({
        name: "Jo",
        email: "jo@example.com",
        phone: "0821234567",
        dates: "1-5 Sep",
        service: "sitting",
        pets: "2",
        pettype: "dog",
        message: "fallback",
      })
    ).toEqual({
      name: "Jo",
      email: "jo@example.com",
      phone: "0821234567",
      dates: "1-5 Sep",
      service: "sitting",
      pets: "2",
      pettype: "dog",
      enquiry: "fallback",
      source: "website",
    });
  });

  it("drops a malformed email so the CRM does not reject the whole lead", () => {
    // The CRM's intake schema 400s on an invalid email; a typo in that one
    // field must not lose the enquiry (the CRM still dedupes by phone).
    expect(buildPartnerLead({ name: "Jo", email: "test@g", phone: "0821234567" }).email).toBeUndefined();
    expect(buildPartnerLead({ name: "Jo", email: "  " }).email).toBeUndefined();
  });
});

describe("CRM forwards on POST /api/submit", () => {
  beforeAll(() => {
    fetchMock.activate();
    fetchMock.disableNetConnect();
  });
  afterEach(() => fetchMock.assertNoPendingInterceptors());

  it("forwards Greyline submissions with the bearer token", async () => {
    await seedFormWithKey(env.CRM_ACCESS_KEY!);
    const got = capture("https://crm.example.com", "/api/enquiries");

    const res = await submit({
      access_key: env.CRM_ACCESS_KEY!,
      firstName: "Jane",
      email: "jane@example.com",
      message: "Hi",
    });
    expect(res.status).toBe(200);
    await waitFor(() => got.body !== "");
    expect(got.headers["authorization"]).toBe("Bearer test-crm-token");
    expect(JSON.parse(got.body)).toMatchObject({
      name: "Jane",
      email: "jane@example.com",
      message: "Hi",
      source: "website",
    });
  });

  it("forwards Partner submissions with the intake secret", async () => {
    await seedFormWithKey(env.PARTNER_ACCESS_KEY!);
    const got = capture("https://crm.partner.example", "/api/leads/intake");

    const res = await submit({
      access_key: env.PARTNER_ACCESS_KEY!,
      name: "Jo",
      enquiry: "Need a sitter",
    });
    expect(res.status).toBe(200);
    await waitFor(() => got.body !== "");
    expect(got.headers["x-intake-secret"]).toBe("test-intake-secret");
    expect(JSON.parse(got.body)).toMatchObject({
      name: "Jo",
      enquiry: "Need a sitter",
      source: "website",
    });
  });

  it("does not call any CRM for other forms", async () => {
    const key = crypto.randomUUID();
    await seedFormWithKey(key);
    // No interceptors registered + disableNetConnect => any fetch would throw
    // inside waitUntil; the submission itself must still succeed and be stored.
    const res = await submit({ access_key: key, name: "Nobody" });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM submissions")
      .first<{ n: number }>();
    expect(row!.n).toBe(1);
  });

  it("still succeeds when the CRM returns an error", async () => {
    await seedFormWithKey(env.CRM_ACCESS_KEY!);
    const got = capture("https://crm.example.com", "/api/enquiries", 500);
    const res = await submit({ access_key: env.CRM_ACCESS_KEY!, message: "x" });
    expect(res.status).toBe(200);
    await waitFor(() => got.body !== "");
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM submissions")
      .first<{ n: number }>();
    expect(row!.n).toBe(1);
  });
});

describe("spam is never forwarded to a CRM", () => {
  beforeAll(() => {
    fetchMock.activate();
    fetchMock.disableNetConnect();
  });

  it("stores a flagged Greyline submission without calling the CRM", async () => {
    await seedFormWithKey(env.CRM_ACCESS_KEY!);
    // No interceptor is registered: with net connect disabled, any forward
    // attempt would throw inside waitUntil and be logged. We assert on the
    // stored row and give the waitUntil a moment to (not) fire.
    const res = await submit({
      access_key: env.CRM_ACCESS_KEY!,
      firstName: "Bot",
      email: "bot@example.com",
      message: "Buy now https://spam.example/x",
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    const row = await env.DB.prepare(
      "SELECT is_spam FROM submissions"
    ).first<{ is_spam: number }>();
    expect(row!.is_spam).toBe(1);
  });
});
