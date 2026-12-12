import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { login, seedUser } from "./helpers";

async function seedFormWithSubmissions(email: string) {
  const userId = await seedUser(email, "pw");
  const cookie = await login(email, "pw");
  const accessKey = crypto.randomUUID();
  const form = await env.DB.prepare(
    "INSERT INTO forms (user_id, name, access_key, notify_email) VALUES (?, 'Contact', ?, 'o@example.com')"
  )
    .bind(userId, accessKey)
    .run();
  const formId = form.meta.last_row_id as number;
  await env.DB.prepare(
    "INSERT INTO submissions (form_id, payload, source_url) VALUES (?, ?, ?)"
  )
    .bind(
      formId,
      JSON.stringify({ name: "First", email: "a@x.com" }),
      "https://site/contact"
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO submissions (form_id, payload) VALUES (?, ?)"
  )
    .bind(formId, JSON.stringify({ name: "Second", phone: "555" }))
    .run();
  return { cookie, formId };
}


async function seedSpam(formId: number, name: string) {
  await env.DB.prepare(
    "INSERT INTO submissions (form_id, payload, is_spam, spam_reason) VALUES (?, ?, 1, 'link')"
  )
    .bind(formId, JSON.stringify({ name }))
    .run();
}

describe("submissions API", () => {
  it("lists submissions newest-first with parsed payloads", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("s1@example.com");
    const res = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions`,
      { headers: { cookie } }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      submissions: { payload: { name: string }; is_read: number }[];
    };
    expect(body.submissions).toHaveLength(2);
    expect(body.submissions[0].payload.name).toBe("Second");
    expect(body.submissions[1].payload.name).toBe("First");
    expect(body.submissions[0].is_read).toBe(0);
  });

  it("404s when listing another user's form", async () => {
    const { formId } = await seedFormWithSubmissions("s2@example.com");
    await seedUser("s3@example.com", "pw");
    const other = await login("s3@example.com", "pw");
    const res = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions`,
      { headers: { cookie: other } }
    );
    expect(res.status).toBe(404);
  });

  it("marks a submission as read", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("s4@example.com");
    const list = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions`,
      { headers: { cookie } }
    );
    const { submissions } = (await list.json()) as {
      submissions: { id: number }[];
    };
    const res = await SELF.fetch(
      `http://test.local/api/submissions/${submissions[0].id}/read`,
      { method: "POST", headers: { cookie } }
    );
    expect(res.status).toBe(200);
    const after = await env.DB.prepare(
      "SELECT is_read FROM submissions WHERE id = ?"
    )
      .bind(submissions[0].id)
      .first<{ is_read: number }>();
    expect(after!.is_read).toBe(1);
  });

  it("cannot mark another user's submission as read", async () => {
    const { formId } = await seedFormWithSubmissions("s5@example.com");
    const sub = await env.DB.prepare(
      "SELECT id FROM submissions WHERE form_id = ? LIMIT 1"
    )
      .bind(formId)
      .first<{ id: number }>();
    await seedUser("s6@example.com", "pw");
    const other = await login("s6@example.com", "pw");
    const res = await SELF.fetch(
      `http://test.local/api/submissions/${sub!.id}/read`,
      { method: "POST", headers: { cookie: other } }
    );
    expect(res.status).toBe(404);
  });

  it("deletes a submission", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("s7@example.com");
    const sub = await env.DB.prepare(
      "SELECT id FROM submissions WHERE form_id = ? LIMIT 1"
    )
      .bind(formId)
      .first<{ id: number }>();
    const res = await SELF.fetch(
      `http://test.local/api/submissions/${sub!.id}`,
      { method: "DELETE", headers: { cookie } }
    );
    expect(res.status).toBe(200);
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM submissions WHERE form_id = ?"
    )
      .bind(formId)
      .first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it("exports CSV with a union of payload columns", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("s8@example.com");
    const res = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions.csv`,
      { headers: { cookie } }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await res.text();
    const lines = text.trim().split("\n");
    expect(lines[0]).toBe("id,created_at,source_url,email,name,phone");
    expect(lines).toHaveLength(3);
    expect(text).toContain("First");
    expect(text).toContain("555");
  });
  it("hides spam from the default listing", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("sp1@example.com");
    await seedSpam(formId, "Spammy");
    const res = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions`,
      { headers: { cookie } }
    );
    const body = (await res.json()) as { submissions: { payload: { name: string } }[] };
    expect(body.submissions.map((x) => x.payload.name)).toEqual(["Second", "First"]);
  });

  it("lists only spam when ?spam=1", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("sp2@example.com");
    await seedSpam(formId, "Spammy");
    const res = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions?spam=1`,
      { headers: { cookie } }
    );
    const body = (await res.json()) as {
      submissions: { payload: { name: string }; is_spam: number; spam_reason: string }[];
    };
    expect(body.submissions).toHaveLength(1);
    expect(body.submissions[0].payload.name).toBe("Spammy");
    expect(body.submissions[0].is_spam).toBe(1);
    expect(body.submissions[0].spam_reason).toBe("link");
  });

  it("excludes spam from the CSV export", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("sp3@example.com");
    await seedSpam(formId, "Spammy");
    const res = await SELF.fetch(
      `http://test.local/api/forms/${formId}/submissions.csv`,
      { headers: { cookie } }
    );
    const text = await res.text();
    expect(text).not.toContain("Spammy");
    expect(text).toContain("First");
  });

  it("lets the owner un-flag a submission as not spam", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("sp4@example.com");
    await seedSpam(formId, "Actually real");
    const row = await env.DB.prepare(
      "SELECT id FROM submissions WHERE is_spam = 1"
    ).first<{ id: number }>();
    const res = await SELF.fetch(`http://test.local/api/submissions/${row!.id}/spam`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ is_spam: false }),
    });
    expect(res.status).toBe(200);
    const after = await env.DB.prepare(
      "SELECT is_spam FROM submissions WHERE id = ?"
    ).bind(row!.id).first<{ is_spam: number }>();
    expect(after!.is_spam).toBe(0);
  });

  it("lets the owner flag a submission as spam", async () => {
    const { cookie, formId } = await seedFormWithSubmissions("sp5@example.com");
    const row = await env.DB.prepare(
      "SELECT id FROM submissions WHERE form_id = ? ORDER BY id LIMIT 1"
    ).bind(formId).first<{ id: number }>();
    const res = await SELF.fetch(`http://test.local/api/submissions/${row!.id}/spam`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ is_spam: true }),
    });
    expect(res.status).toBe(200);
    const after = await env.DB.prepare(
      "SELECT is_spam, spam_reason FROM submissions WHERE id = ?"
    ).bind(row!.id).first<{ is_spam: number; spam_reason: string }>();
    expect(after!.is_spam).toBe(1);
    expect(after!.spam_reason).toBe("manual");
  });

  it("cannot change the spam flag on another user's submission", async () => {
    const { formId } = await seedFormWithSubmissions("sp6@example.com");
    await seedSpam(formId, "Spammy");
    await seedUser("sp7@example.com", "pw");
    const other = await login("sp7@example.com", "pw");
    const row = await env.DB.prepare(
      "SELECT id FROM submissions WHERE is_spam = 1"
    ).first<{ id: number }>();
    const res = await SELF.fetch(`http://test.local/api/submissions/${row!.id}/spam`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: other },
      body: JSON.stringify({ is_spam: false }),
    });
    expect(res.status).toBe(404);
  });
});
