import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, validSession } from "./lib/auth";

// Everything is behind the password except the login page, the endpoints that check their own
// key (the Muse brief, the health check, the app connectors and the Barback), and the ChatGPT sign-in
// return, which checks the one-time state value it issued.
const OPEN = ["/login", "/api/login", "/api/lastcall", "/api/selftest", "/api/mcp", "/api/barback", "/auth/callback"];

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
