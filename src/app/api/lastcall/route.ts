// Last Call: the endpoint Moonshine (Muse) connects to as a custom API connector.
// Muse sends: GET /api/lastcall with "Authorization: Bearer <HUB_API_TOKEN>". The app uses the login cookie.
import { cookies } from "next/headers";
import { COOKIE, validApiToken, validSession } from "@/lib/auth";
import { lastCall } from "@/lib/bar";
import { now, setSetting } from "@/lib/db";
import { guard } from "@/lib/http";

export const maxDuration = 120;

export async function GET(req: Request) {
  const muse = validApiToken(req.headers.get("authorization"));
  if (!muse && !(await validSession((await cookies()).get(COOKIE)?.value))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return guard(async () => {
    if (muse) await setSetting("muse_seen", now());
    return { generated_at: now(), ...(await lastCall()) };
  });
}
