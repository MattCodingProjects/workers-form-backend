#!/usr/bin/env node
// Provision a dashboard user. Usage:
//   node scripts/create-user.mjs "Alice Smith" alice@example.com s3cret           (local D1)
//   node scripts/create-user.mjs "Alice Smith" alice@example.com s3cret --remote  (production D1)
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [name, email, password] = process.argv.slice(2, 5);
const remote = process.argv.includes("--remote");

if (!name || !email || !password) {
  console.error(
    'Usage: node scripts/create-user.mjs "<name>" <email> <password> [--remote]'
  );
  process.exit(1);
}

const PBKDF2_ITERATIONS = 100_000;

function toB64(buf) {
  return Buffer.from(buf).toString("base64");
}

const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey(
  "raw",
  new TextEncoder().encode(password),
  "PBKDF2",
  false,
  ["deriveBits"]
);
const bits = await crypto.subtle.deriveBits(
  { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
  key,
  256
);
const hash = `pbkdf2$${PBKDF2_ITERATIONS}$${toB64(salt)}$${toB64(bits)}`;

const sqlEscape = (s) => s.replace(/'/g, "''");
const sql = `INSERT INTO users (email, password_hash, name) VALUES ('${sqlEscape(
  email.toLowerCase().trim()
)}', '${sqlEscape(hash)}', '${sqlEscape(name)}');`;

// Use a temp .sql file: on Windows, shell arg re-splitting mangles inline SQL.
const dir = mkdtempSync(join(tmpdir(), "create-user-"));
const sqlFile = join(dir, "insert-user.sql");
writeFileSync(sqlFile, sql);

const args = [
  "wrangler",
  "d1",
  "execute",
  "form-submit",
  remote ? "--remote" : "--local",
  "--file",
  sqlFile,
];
console.log(`Creating user ${email} (${remote ? "REMOTE" : "local"})...`);
try {
  execFileSync("npx", args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Done.");
