import { Hono } from "hono";
import { requireAuth, type AuthedEnv } from "./auth";

export const formsRoutes = new Hono<AuthedEnv>();

formsRoutes.use("*", requireAuth);

formsRoutes.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT f.id, f.name, f.access_key, f.notify_email, f.created_at,
            COALESCE(SUM(CASE WHEN s.is_spam = 0 THEN 1 ELSE 0 END), 0) AS submission_count,
            COALESCE(SUM(CASE WHEN s.is_spam = 0 AND s.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count,
            COALESCE(SUM(CASE WHEN s.is_spam = 1 THEN 1 ELSE 0 END), 0) AS spam_count
     FROM forms f
     LEFT JOIN submissions s ON s.form_id = f.id
     WHERE f.user_id = ?
     GROUP BY f.id
     ORDER BY f.created_at DESC, f.id DESC`
  )
    .bind(c.get("userId"))
    .all();
  return c.json({ forms: results });
});

formsRoutes.post("/", async (c) => {
  const body = await c.req
    .json<{ name?: string; notify_email?: string }>()
    .catch(() => null);
  const name = body?.name?.trim();
  const notifyEmail = body?.notify_email?.trim();
  if (!name || !notifyEmail || !notifyEmail.includes("@")) {
    return c.json({ error: "name and a valid notify_email are required" }, 400);
  }
  const accessKey = crypto.randomUUID();
  const result = await c.env.DB.prepare(
    "INSERT INTO forms (user_id, name, access_key, notify_email) VALUES (?, ?, ?, ?)"
  )
    .bind(c.get("userId"), name, accessKey, notifyEmail)
    .run();
  return c.json(
    {
      id: result.meta.last_row_id,
      name,
      access_key: accessKey,
      notify_email: notifyEmail,
    },
    201
  );
});

formsRoutes.delete("/:id", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id)) return c.json({ error: "Not found" }, 404);
  const result = await c.env.DB.prepare(
    "DELETE FROM forms WHERE id = ? AND user_id = ?"
  )
    .bind(id, c.get("userId"))
    .run();
  if (result.meta.changes === 0) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});
