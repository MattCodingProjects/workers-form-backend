const PBKDF2_ITERATIONS = 100_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function toB64(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function fromB64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function pbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256
  );
  return toB64(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toB64(salt.buffer as ArrayBuffer)}$${hash}`;
}

export async function verifyPassword(
  password: string,
  stored: string
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  let salt: Uint8Array;
  try {
    salt = fromB64(parts[2]);
  } catch {
    return false;
  }
  const hash = await pbkdf2(password, salt, iterations);
  return hash === parts[3];
}

async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(data)
  );
  return toB64(sig);
}

export async function createSessionToken(
  userId: number,
  secret: string,
  now: number = Date.now()
): Promise<string> {
  const payload = `${userId}.${now + SESSION_TTL_MS}`;
  return `${payload}.${await hmacSign(secret, payload)}`;
}

export async function verifySessionToken(
  token: string,
  secret: string,
  now: number = Date.now()
): Promise<number | null> {
  const firstDot = token.indexOf(".");
  const secondDot = token.indexOf(".", firstDot + 1);
  if (firstDot < 1 || secondDot < 0) return null;
  const payload = token.slice(0, secondDot);
  const sig = token.slice(secondDot + 1);
  if (sig !== (await hmacSign(secret, payload))) return null;
  const userId = parseInt(token.slice(0, firstDot), 10);
  const expiry = parseInt(token.slice(firstDot + 1, secondDot), 10);
  if (!Number.isFinite(userId) || !Number.isFinite(expiry)) return null;
  if (now > expiry) return null;
  return userId;
}
