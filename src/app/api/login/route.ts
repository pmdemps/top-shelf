import { NextResponse } from "next/server";
import { COOKIE, checkPassword, sessionToken } from "@/lib/auth";
import { dropSetting, getSettings, setSetting } from "@/lib/db";

// Password guessing is slowed down per caller: eight wrong tries, then a fifteen-minute wait.
const TRIES = 8;
const WAIT = 15 * 60_000;
async function caller(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${process.env.HUB_SECRET ?? ""}:${ip}`));
  return `login:${Buffer.from(hash).toString("base64url").slice(0, 22)}`;
}

export async function POST(req: Request) {
  const { password } = await req.json().catch(() => ({ password: "" }));
  const key = await caller(req);
  const seen = ((await getSettings())[key] as { n: number; at: number } | undefined) ?? { n: 0, at: 0 };
  const fresh = Date.now() - seen.at < WAIT;
  if (fresh && seen.n >= TRIES) return NextResponse.json({ error: "Too many wrong tries. Wait fifteen minutes." }, { status: 429 });
  if (!(await checkPassword(String(password ?? "")))) {
    await setSetting(key, { n: fresh ? seen.n + 1 : 1, at: Date.now() });
    return NextResponse.json({ error: "Wrong password" }, { status: 401 });
  }
  if (seen.n) await dropSetting(key);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await sessionToken(), {
    httpOnly: true,
    secure: new URL(req.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE);
  return res;
}
