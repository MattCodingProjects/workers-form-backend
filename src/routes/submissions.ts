import { Hono } from "hono";
import { requireAuth, type AuthedEnv } from "./auth";

export const submissionsRoutes = new Hono<AuthedEnv>();

submissionsRoutes.use("*", requireAuth);

async function ownedForm(
  c: { env: { DB: D1Database } },
  formId: number,
  userId: number
): Promise<boolean> {
  const row = await c.env.DB.prepare(
    "SELECT id FROM forms WHERE id = ? AND user_id = ?"
  )
    .bind(formId, userId)
    .first();
  return row !== null;
}

type SubmissionRow = {
  id: number;
  payload: string;
  source_url: string | null;
  is_read: number;
  is_spam: number;
  spam_reason: string | null;
  created_at: string;
};

submissionsRoutes.get("/forms/:id/submissions", async (c) => {
  const formId = parseInt(c.req.param("id"), 10);
  if (
    !Number.isFinite(formId) ||
    !(await ownedForm(c, formId, c.get("userId")))
  ) {
    return c.json({ error: "Not found" }, 404);
  }
  const spam = c.req.query("spam") === "1" ? 1 : 0;
  const { results } = await c.env.DB.prepare(
    "SELECT id, payload, source_url, is_read, is_spam, spam_reason, created_at FROM submissions WHERE form_id = ? AND is_spam = ? ORDER BY id DESC"
  )
    .bind(formId, spam)
    .all<SubmissionRow>();
  return c.json({
    submissions: results.map((r) => ({ ...r, payload: JSON.parse(r.payload) })),
  });
});

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

submissionsRoutes.get("/forms/:id/submissions.csv", async (c) => {
  const formId = parseInt(c.req.param("id"), 10);
  if (
    !Number.isFinite(formId) ||
    !(await ownedForm(c, formId, c.get("userId")))
  ) {
    return c.json({ error: "Not found" }, 404);
  }
  const { results } = await c.env.DB.prepare(
    "SELECT id, payload, source_url, created_at FROM submissions WHERE form_id = ? AND is_spam = 0 ORDER BY id DESC"
  )
    .bind(formId)
    .all<SubmissionRow>();

  const rows = results.map((r) => ({
    ...r,
    payload: JSON.parse(r.payload) as Record<string, string>,
  }));
  const fieldKeys = [
    ...new Set(rows.flatMap((r) => Object.keys(r.payload))),
  ].sort();
  const header = ["id", "created_at", "source_url", ...fieldKeys];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        String(r.id),
        r.created_at,
        r.source_url ?? "",
        ...fieldKeys.map((k) => r.payload[k] ?? ""),
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return c.body(lines.join("\n") + "\n", 200, {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="form-${formId}-submissions.csv"`,
  });
});

submissionsRoutes.post("/submissions/:id/read", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id)) return c.json({ error: "Not found" }, 404);
  const result = await c.env.DB.prepare(
    `UPDATE submissions SET is_read = 1
     WHERE id = ? AND form_id IN (SELECT id FROM forms WHERE user_id = ?)`
  )
    .bind(id, c.get("userId"))
    .run();
  if (result.meta.changes === 0) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});

submissionsRoutes.post("/submissions/:id/spam", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id)) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<{ is_spam?: boolean }>().catch(() => null);
  if (typeof body?.is_spam !== "boolean") {
    return c.json({ error: "is_spam (boolean) is required" }, 400);
  }
  // Flagging by hand records "manual"; un-flagging keeps the original reason
  // so the history of why it was caught is not lost.
  const result = await c.env.DB.prepare(
    `UPDATE submissions
     SET is_spam = ?, spam_reason = CASE WHEN ? = 1 THEN 'manual' ELSE spam_reason END
     WHERE id = ? AND form_id IN (SELECT id FROM forms WHERE user_id = ?)`
  )
    .bind(body.is_spam ? 1 : 0, body.is_spam ? 1 : 0, id, c.get("userId"))
    .run();
  if (result.meta.changes === 0) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});

submissionsRoutes.delete("/submissions/:id", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id)) return c.json({ error: "Not found" }, 404);
  const result = await c.env.DB.prepare(
    `DELETE FROM submissions
     WHERE id = ? AND form_id IN (SELECT id FROM forms WHERE user_id = ?)`
  )
    .bind(id, c.get("userId"))
    .run();
  if (result.meta.changes === 0) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});
