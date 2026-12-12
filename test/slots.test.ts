import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { insertBookingIfFree, takenSlots } from "../src/booking";
import { seedUser } from "./helpers";

async function seedForm(accessKey: string): Promise<number> {
  const userId = await seedUser(`u${crypto.randomUUID()}@example.com`, "pw");
  const r = await env.DB.prepare(
    "INSERT INTO forms (user_id, name, access_key, notify_email) VALUES (?, 'Keelson bookings', ?, 'owner@example.com')"
  ).bind(userId, accessKey).run();
  return r.meta.last_row_id as number;
}

const slots = (q: string) => SELF.fetch(`http://test.local/api/slots?${q}`);

describe("booking D1 helpers", () => {
  it("sees the test binding", () => {
    expect(env.BOOKING_ACCESS_KEYS).toContain("test-booking-key");
  });

  it("insertBookingIfFree stores once and refuses the same slot", async () => {
    const id = await seedForm("test-booking-key");
    const p = { date: "2026-10-14", time: "10:30", name: "A" };
    expect(await insertBookingIfFree(env.DB, id, p, null)).toBe(true);
    expect(await insertBookingIfFree(env.DB, id, { ...p, name: "B" }, null)).toBe(false);
    expect(await insertBookingIfFree(env.DB, id, { ...p, time: "11:00" }, null)).toBe(true);
    expect(await takenSlots(env.DB, id, "2026-10-14")).toEqual(["10:30", "11:00"]);
  });

  it("ignores spam rows and other dates", async () => {
    const id = await seedForm("test-booking-key");
    await env.DB.prepare(
      "INSERT INTO submissions (form_id, payload, is_spam, spam_reason) VALUES (?, ?, 1, 'honeypot')"
    ).bind(id, JSON.stringify({ date: "2026-10-14", time: "09:00" })).run();
    await insertBookingIfFree(env.DB, id, { date: "2026-10-15", time: "09:00" }, null);
    expect(await takenSlots(env.DB, id, "2026-10-14")).toEqual([]);
  });
});

describe("GET /api/slots", () => {
  it("lists taken times for a booking form", async () => {
    const id = await seedForm("test-booking-key");
    await insertBookingIfFree(env.DB, id, { date: "2026-10-14", time: "14:00" }, null);
    const res = await slots("access_key=test-booking-key&date=2026-10-14");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ taken: ["14:00"] });
  });

  it("frees a slot when its submission is deleted", async () => {
    const id = await seedForm("test-booking-key");
    await insertBookingIfFree(env.DB, id, { date: "2026-10-14", time: "14:00" }, null);
    await env.DB.prepare("DELETE FROM submissions WHERE form_id = ?").bind(id).run();
    const res = await slots("access_key=test-booking-key&date=2026-10-14");
    expect(await res.json()).toEqual({ taken: [] });
  });

  it("400s on missing or malformed params", async () => {
    expect((await slots("date=2026-10-14")).status).toBe(400);
    expect((await slots("access_key=test-booking-key")).status).toBe(400);
    expect((await slots("access_key=test-booking-key&date=14-10-2026")).status).toBe(400);
  });

  it("404s for forms that are not booking forms", async () => {
    await seedForm("ordinary-key");
    expect((await slots("access_key=ordinary-key&date=2026-10-14")).status).toBe(404);
    expect((await slots("access_key=test-booking-key-2&date=2026-10-14")).status).toBe(404); // listed but no form row
  });
});
