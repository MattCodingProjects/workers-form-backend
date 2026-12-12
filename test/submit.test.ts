import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { seedUser } from "./helpers";

async function seedForm(notify = "owner@example.com"): Promise<string> {
  const userId = await seedUser(`u${crypto.randomUUID()}@example.com`, "pw");
  const accessKey = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO forms (user_id, name, access_key, notify_email) VALUES (?, 'Contact', ?, ?)"
  )
    .bind(userId, accessKey, notify)
    .run();
  return accessKey;
}

function formBody(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields);
}

describe("POST /api/submit", () => {
  it("stores a submission and returns JSON success for AJAX callers", async () => {
    const key = await seedForm();
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        access_key: key,
        name: "Jane",
        email: "jane@example.com",
        message: "Hello!",
      }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { success: boolean }).success).toBe(true);

    const row = await env.DB.prepare(
      "SELECT payload, source_url FROM submissions"
    ).first<{ payload: string; source_url: string | null }>();
    expect(row).not.toBeNull();
    const payload = JSON.parse(row!.payload);
    expect(payload).toEqual({
      name: "Jane",
      email: "jane@example.com",
      message: "Hello!",
    });
  });

  it("redirects browser form posts to the thank-you page", async () => {
    const key = await seedForm();
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        referer: "https://business.example.com/contact",
      },
      body: formBody({ access_key: key, name: "Jo" }),
      redirect: "manual",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/thanks");

    const row = await env.DB.prepare(
      "SELECT source_url FROM submissions"
    ).first<{ source_url: string }>();
    expect(row!.source_url).toBe("https://business.example.com/contact");
  });

  it("honors a custom redirect field", async () => {
    const key = await seedForm();
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: formBody({
        access_key: key,
        redirect: "https://business.example.com/thanks",
        name: "Jo",
      }),
      redirect: "manual",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      "https://business.example.com/thanks"
    );
  });

  it("strips meta fields from the stored payload", async () => {
    const key = await seedForm();
    await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: formBody({
        access_key: key,
        botcheck: "",
        redirect: "https://x.example.com/t",
        name: "Jo",
      }),
      redirect: "manual",
    });
    const row = await env.DB.prepare("SELECT payload FROM submissions").first<{
      payload: string;
    }>();
    expect(JSON.parse(row!.payload)).toEqual({ name: "Jo" });
  });

  it("stores honeypot submissions as spam instead of dropping them", async () => {
    const key = await seedForm();
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        access_key: key,
        botcheck: "I am a bot",
        name: "Bot",
      }),
    });
    expect(res.status).toBe(200); // bot sees success
    const row = await env.DB.prepare(
      "SELECT payload, is_spam, spam_reason FROM submissions"
    ).first<{ payload: string; is_spam: number; spam_reason: string }>();
    expect(row!.is_spam).toBe(1);
    expect(row!.spam_reason).toBe("honeypot");
    expect(JSON.parse(row!.payload)).toEqual({ name: "Bot" });
  });

  it("stores link spam flagged, with success reported to the sender", async () => {
    const key = await seedForm();
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        access_key: key,
        name: "Bot",
        message: "Cheap solar at https://spam.example/deal",
      }),
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT is_spam, spam_reason FROM submissions"
    ).first<{ is_spam: number; spam_reason: string }>();
    expect(row!.is_spam).toBe(1);
    expect(row!.spam_reason).toBe("link");
  });

  it("stores normal submissions with is_spam = 0", async () => {
    const key = await seedForm();
    await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ access_key: key, name: "Jane", message: "Hi" }),
    });
    const row = await env.DB.prepare(
      "SELECT is_spam, spam_reason FROM submissions"
    ).first<{ is_spam: number; spam_reason: string | null }>();
    expect(row!.is_spam).toBe(0);
    expect(row!.spam_reason).toBeNull();
  });

  it("returns 404 for an unknown access key", async () => {
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ access_key: crypto.randomUUID(), name: "X" }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 400 when access_key is missing", async () => {
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "X" }),
    });
    expect(res.status).toBe(400);
  });

  it("sends CORS headers so any site can POST via fetch", async () => {
    const key = await seedForm();
    const res = await SELF.fetch("http://test.local/api/submit", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://business.example.com",
      },
      body: JSON.stringify({ access_key: key, name: "Jo" }),
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
