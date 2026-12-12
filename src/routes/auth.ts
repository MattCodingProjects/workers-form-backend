import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import {
  createSessionToken,
  verifyPassword,
  verifySessionToken,
} from "../auth";
import type { Env } from "../index";

export type AuthedEnv = { Bindings: Env; Variables: { userId: number } };

export const requireAuth = createMiddleware<AuthedEnv>(async (c, next) => {
  const token = getCookie(c, "session");
  const userId = token
    ? await verifySessionToken(token, c.env.SESSION_SECRET)
    : null;
  if (userId === null) return c.json({ error: "Unauthorized" }, 401);
  c.set("userId", userId);
  await next();
});

export const authRoutes = new Hono<AuthedEnv>();

authRoutes.post("/login", async (c) => {
  const body = await c.req
    .json<{ email?: string; password?: string }>()
    .catch(() => null);
  const email = body?.email?.trim().toLowerCase();
  const password = body?.password;
  if (!email || !password) {
    return c.json({ error: "Email and password are required" }, 400);
  }
  const user = await c.env.DB.prepare(
    "SELECT id, email, password_hash, name FROM users WHERE email = ?"
  )
    .bind(email)
    .first<{ id: number; email: string; password_hash: string; name: string }>();
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return c.json({ error: "Invalid email or password" }, 401);
  }
  const token = await createSessionToken(user.id, c.env.SESSION_SECRET);
  setCookie(c, "session", token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
  return c.json({ id: user.id, name: user.name, email: user.email });
});

authRoutes.post("/logout", (c) => {
  deleteCookie(c, "session", { path: "/" });
  return c.json({ ok: true });
});

authRoutes.get("/me", requireAuth, async (c) => {
  const user = await c.env.DB.prepare(
    "SELECT id, name, email FROM users WHERE id = ?"
  )
    .bind(c.get("userId"))
    .first();
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  return c.json(user);
});
