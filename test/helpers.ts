import { SELF, env } from "cloudflare:test";
import { expect } from "vitest";
import { hashPassword } from "../src/auth";

export async function seedUser(
  email: string,
  password: string,
  name = "Test User"
): Promise<number> {
  const hash = await hashPassword(password);
  const result = await env.DB.prepare(
    "INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)"
  )
    .bind(email, hash, name)
    .run();
  return result.meta.last_row_id as number;
}

export async function login(email: string, password: string): Promise<string> {
  const res = await SELF.fetch("http://test.local/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(/session=[^;]+/);
  expect(match).not.toBeNull();
  return match![0];
}
