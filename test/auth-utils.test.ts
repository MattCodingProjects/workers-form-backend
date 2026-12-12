import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  hashPassword,
  verifyPassword,
  verifySessionToken,
} from "../src/auth";

describe("password hashing", () => {
  it("verifies a correct password", async () => {
    const hash = await hashPassword("hunter2");
    expect(hash.startsWith("pbkdf2$100000$")).toBe(true);
    expect(await verifyPassword("hunter2", hash)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const hash = await hashPassword("hunter2");
    expect(await verifyPassword("hunter3", hash)).toBe(false);
  });

  it("produces unique salts", async () => {
    expect(await hashPassword("x")).not.toBe(await hashPassword("x"));
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("session tokens", () => {
  const SECRET = "test-secret";

  it("round-trips a user id", async () => {
    const token = await createSessionToken(42, SECRET);
    expect(await verifySessionToken(token, SECRET)).toBe(42);
  });

  it("rejects a tampered token", async () => {
    const token = await createSessionToken(42, SECRET);
    const tampered = token.replace(/^42/, "43");
    expect(await verifySessionToken(tampered, SECRET)).toBeNull();
  });

  it("rejects the wrong secret", async () => {
    const token = await createSessionToken(42, SECRET);
    expect(await verifySessionToken(token, "other-secret")).toBeNull();
  });

  it("rejects an expired token", async () => {
    const past = 1_000_000; // created long ago
    const token = await createSessionToken(42, SECRET, past);
    const farFuture = past + 31 * 24 * 60 * 60 * 1000; // 31 days later
    expect(await verifySessionToken(token, SECRET, farFuture)).toBeNull();
  });

  it("rejects garbage", async () => {
    expect(await verifySessionToken("not.a.token", SECRET)).toBeNull();
    expect(await verifySessionToken("", SECRET)).toBeNull();
  });
});
