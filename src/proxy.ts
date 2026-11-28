import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, validSession } from "./lib/auth";

// Everything is behind the password except the login page, the two endpoints that check their
// own token (the Muse brief and the health check), and the ChatGPT sign-in return, which checks
// the one-time state value it issued.
const OPEN = ["/login", "/api/login", "/api/lastcall", "/api/selftest", "/auth/callback"];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (OPEN.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();
  if (await validSession(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico).*)"],
};
