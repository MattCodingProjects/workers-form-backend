import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { seedUser } from "./helpers";

async function seedForm(accessKey: string): Promise<void> {
  const userId = await seedUser(`u${crypto.randomUUID()}@example.com`, "pw");
  await env.DB.prepare(
    "INSERT INTO forms (user_id, name, access_key, notify_email) VALUES (?, 'Form', ?, 'owner@example.com')"
  ).bind(userId, accessKey).run();
}

/** A Wednesday 3-9 days from now, as YYYY-MM-DD (always valid & bookable). */
function nextWednesday(): string {
  const d = new Date(Date.now() + 3 * 86400000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const post = (body: Record<string, string>) =>
  SELF.fetch("http://test.local/api/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const booking = (over: Record<string, string> = {}) => ({
  access_key: "test-booking-key",
  date: nextWednesday(),
  time: "10:30",
  name: "Thandi",
  email: "thandi@example.com",
  phone: "082 123 4567",
  meeting: "Zoom",
  ...over,
});

const count = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM submissions").first<{ n: number }>())!.n;

describe("booking forms on POST /api/submit", () => {
  it("accepts a valid booking", async () => {
    await seedForm("test-booking-key");
    const res = await post(booking());
    expect(res.status).toBe(200);
    expect(await count()).toBe(1);
  });

  it("409s a second booking for the same slot and stores nothing", async () => {
    await seedForm("test-booking-key");
    expect((await post(booking())).status).toBe(200);
    const res = await post(booking({ name: "Ruan", email: "ruan@example.com" }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toMatch(/taken/i);
    expect(await count()).toBe(1);
  });

  it("lets exactly one of two simultaneous bookings win", async () => {
    await seedForm("test-booking-key");
    const [a, b] = await Promise.all([post(booking()), post(booking({ name: "Ruan" }))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await count()).toBe(1);
  });

  it("400s invalid slots and fields without storing", async () => {
    await seedForm("test-booking-key");
    for (const bad of [
      { time: "20:00" },
      { time: "10:15" },
      { date: "2026-02-30" },
      { email: "nope" },
      { name: "" },
    ]) {
      const res = await post(booking(bad));
      expect(res.status).toBe(400);
    }
    expect(await count()).toBe(0);
  });

  it("stores honeypot bookings as spam, reports success, and keeps the slot free", async () => {
    await seedForm("test-booking-key");
    const spam = await post(booking({ botcheck: "x" }));
    expect(spam.status).toBe(200);
    const real = await post(booking());
    expect(real.status).toBe(200);
    const rows = await env.DB.prepare("SELECT is_spam FROM submissions ORDER BY id").all<{ is_spam: number }>();
    expect(rows.results.map((r) => r.is_spam)).toEqual([1, 0]);
  });

  it("does not apply slot rules to ordinary forms with date/time fields", async () => {
    await seedForm("ordinary-key");
    const body = { access_key: "ordinary-key", date: "whenever", time: "20:00", name: "Jo" };
    expect((await post(body)).status).toBe(200);
    expect((await post(body)).status).toBe(200);
    expect(await count()).toBe(2);
  });
});
