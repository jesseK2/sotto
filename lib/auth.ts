import type { NextRequest } from "next/server";
import { userForToken, type User } from "./db";

export const SESSION_COOKIE = "cc_session";

/**
 * Password hashing must run on Workers too, where node:crypto's scrypt is not
 * available. PBKDF2-SHA256 through Web Crypto is available everywhere.
 *
 * Legacy `salt:hash` rows from the first release used scrypt; they still
 * verify (on Node) so nobody has to reset a password.
 */
/** Workers refuses PBKDF2 above 100k iterations, so 100k is the ceiling. */
const ITERATIONS = 100_000;

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function pbkdf2(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode(salt),
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return toHex(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomSalt();
  const hash = await pbkdf2(password, salt);
  return `pbkdf2$${ITERATIONS}$${salt}$${hash}`;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  if (stored.startsWith("pbkdf2$")) {
    const [, iterations, salt, hash] = stored.split("$");
    if (!salt || !hash) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: new TextEncoder().encode(salt),
        iterations: Number(iterations) || ITERATIONS,
        hash: "SHA-256",
      },
      key,
      256,
    );
    return safeEqual(toHex(bits), hash);
  }

  // legacy: "salt:scryptHash"
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  try {
    const { scrypt } = await import(/* webpackIgnore: true */ "node:" + "crypto");
    const derived: any = await new Promise((resolve, reject) =>
      scrypt(password, salt, 64, (err: any, key: any) =>
        err ? reject(err) : resolve(key),
      ),
    );
    return safeEqual(toHex(derived), hash);
  } catch {
    return false;
  }
}

export async function userFromRequest(
  req: NextRequest,
): Promise<User | undefined> {
  return userForToken(req.cookies.get(SESSION_COOKIE)?.value);
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 30 * 86400,
  };
}

export { fromHex };
