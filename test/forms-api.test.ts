import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { login, seedUser } from "./helpers";

async function createForm(
  cookie: string,
  name = "Contact",
  notify = "owner@example.com"
) {
  const res = await SELF.fetch("http://test.local/api/forms", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ name, notify_email: notify }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as {
    id: number;
    name: string;
    access_key: string;
    notify_email: string;
  };
}

describe("forms API", () => {
  it("requires auth", async () => {
    const res = await SELF.fetch("http://test.local/api/forms");
    expect(res.status).toBe(401);
  });

  it("creates a form with a generated access key", async () => {
    await seedUser("f1@example.com", "pw");
    const cookie = await login("f1@example.com", "pw");
    const form = await createForm(cookie, "Contact Form", "biz@example.com");
    expect(form.name).toBe("Contact Form");
    expect(form.notify_email).toBe("biz@example.com");
    expect(form.access_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rejects creation with missing fields", async () => {
    await seedUser("f2@example.com", "pw");
    const cookie = await login("f2@example.com", "pw");
    const res = await SELF.fetch("http://test.local/api/forms", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "" }),
    });
    expect(res.status).toBe(400);
  });

  it("lists only the caller's forms, with counts", async () => {
    await seedUser("f3@example.com", "pw");
    await seedUser("f4@example.com", "pw");
    const cookieA = await login("f3@example.com", "pw");
    const cookieB = await login("f4@example.com", "pw");
    await createForm(cookieA, "A's form");
    await createForm(cookieB, "B's form");

    const res = await SELF.fetch("http://test.local/api/forms", {
      headers: { cookie: cookieA },
    });
    const body = (await res.json()) as {
      forms: { name: string; submission_count: number; unread_count: number }[];
    };
    expect(body.forms).toHaveLength(1);
    expect(body.forms[0].name).toBe("A's form");
    expect(body.forms[0].submission_count).toBe(0);
    expect(body.forms[0].unread_count).toBe(0);
  });

  it("deletes own form", async () => {
    await seedUser("f5@example.com", "pw");
    const cookie = await login("f5@example.com", "pw");
    const form = await createForm(cookie);
    const res = await SELF.fetch(`http://test.local/api/forms/${form.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    const list = await SELF.fetch("http://test.local/api/forms", {
      headers: { cookie },
    });
    expect(((await list.json()) as { forms: unknown[] }).forms).toHaveLength(0);
  });

  it("cannot delete another user's form", async () => {
    await seedUser("f6@example.com", "pw");
    await seedUser("f7@example.com", "pw");
    const cookieA = await login("f6@example.com", "pw");
    const cookieB = await login("f7@example.com", "pw");
    const form = await createForm(cookieA);
    const res = await SELF.fetch(`http://test.local/api/forms/${form.id}`, {
      method: "DELETE",
      headers: { cookie: cookieB },
    });
    expect(res.status).toBe(404);
  });
  it("excludes spam from submission and unread counts and exposes spam_count", async () => {
    await seedUser("f9@example.com", "pw");
    const cookie = await login("f9@example.com", "pw");
    const form = await createForm(cookie);
    await env.DB.prepare(
      "INSERT INTO submissions (form_id, payload) VALUES (?, '{}')"
    ).bind(form.id).run();
    await env.DB.prepare(
      "INSERT INTO submissions (form_id, payload, is_spam, spam_reason) VALUES (?, '{}', 1, 'link')"
    ).bind(form.id).run();
    const res = await SELF.fetch("http://test.local/api/forms", { headers: { cookie } });
    const body = (await res.json()) as {
      forms: { submission_count: number; unread_count: number; spam_count: number }[];
    };
    expect(body.forms[0].submission_count).toBe(1);
    expect(body.forms[0].unread_count).toBe(1);
    expect(body.forms[0].spam_count).toBe(1);
  });
});
