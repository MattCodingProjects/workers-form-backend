import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { login, seedUser } from "./helpers";

describe("auth API", () => {
  it("logs in with correct credentials and sets a session cookie", async () => {
    await seedUser("a@example.com", "pw-alpha", "Alice");
    const res = await SELF.fetch("http://test.local/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@example.com", password: "pw-alpha" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string; email: string };
    expect(body.name).toBe("Alice");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("session=");
    expect(cookie).toContain("HttpOnly");
  });

  it("is case-insensitive on email", async () => {
    await seedUser("b@example.com", "pw-beta");
    const cookie = await login("B@Example.COM", "pw-beta");
    expect(cookie).toContain("session=");
  });

  it("rejects a wrong password with 401", async () => {
    await seedUser("c@example.com", "right");
    const res = await SELF.fetch("http://test.local/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "c@example.com", password: "wrong" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects an unknown email with 401", async () => {
    const res = await SELF.fetch("http://test.local/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "nobody@example.com", password: "x" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects missing fields with 400", async () => {
    const res = await SELF.fetch("http://test.local/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("GET /api/me returns the logged-in user", async () => {
    await seedUser("d@example.com", "pw-delta", "Dana");
    const cookie = await login("d@example.com", "pw-delta");
    const res = await SELF.fetch("http://test.local/api/me", {
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string };
    expect(body.name).toBe("Dana");
  });

  it("GET /api/me without a session returns 401", async () => {
    const res = await SELF.fetch("http://test.local/api/me");
    expect(res.status).toBe(401);
  });

  it("logout clears the session cookie", async () => {
    await seedUser("e@example.com", "pw-echo");
    const cookie = await login("e@example.com", "pw-echo");
    const res = await SELF.fetch("http://test.local/api/logout", {
      method: "POST",
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("session=;");
  });
});
