// The Claude app's way in: a remote MCP endpoint, added in Claude as a custom connector.
// It checks its own key (the Back Bar shows it to the owner), so the hub password isn't involved.
import { allowed, handle } from "@/lib/mcp";

export const maxDuration = 60;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function POST(req: Request) {
  if (!(await allowed(req.headers.get("authorization")))) return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }, 401);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(handle))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await handle(body);
  return out ? json(out) : new Response(null, { status: 202 });
}

// No event stream is offered, which the protocol allows: every reply comes straight back from the POST.
const notOffered = () => new Response(null, { status: 405, headers: { allow: "POST" } });
export const GET = notOffered;
export const DELETE = notOffered;
