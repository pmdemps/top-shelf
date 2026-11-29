// The HTTP side of the connector endpoint, shared by /api/mcp (key in a bearer header) and
// /api/mcp/<key> (key in the address, for apps whose connector form only takes an address).
import { handle, whose } from "./mcp";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function serve(req: Request, key: string | null) {
  const app = await whose(key);
  if (!app) return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }, 401);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(app, m)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await handle(app, body);
  return out ? json(out) : new Response(null, { status: 202 });
}

// No event stream is offered, which the protocol allows: every reply comes straight back from the POST.
export const notOffered = () => new Response(null, { status: 405, headers: { allow: "POST" } });
