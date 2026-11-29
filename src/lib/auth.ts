// Tiny single-user auth: a password you set in HUB_PASSWORD, stored as a hashed cookie.
export const COOKIE = "ts_session";

export async function sessionToken() {
  const pw = process.env.HUB_PASSWORD ?? "";
  const secret = process.env.HUB_SECRET ?? "";
  const data = new TextEncoder().encode(`${pw}:${secret}:top-shelf`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function checkPassword(pw: string) {
  const real = process.env.HUB_PASSWORD;
  return !!real && safeEqual(pw, real);
}

export async function validSession(cookie: string | undefined) {
  if (!cookie || !process.env.HUB_PASSWORD) return false;
  return safeEqual(cookie, await sessionToken());
}

// For outside callers like Muse: "Authorization: Bearer <HUB_API_TOKEN>"
export function validApiToken(header: string | null) {
  const token = process.env.HUB_API_TOKEN;
  if (!token || !header?.startsWith("Bearer ")) return false;
  return safeEqual(header.slice(7), token);
}
