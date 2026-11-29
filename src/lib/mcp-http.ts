// The HTTP side of the connector endpoint, shared by /api/mcp and /api/mcp/<key> (the key in the address,
// for apps whose connector form only takes an address).
import { handle, whose } from "./mcp";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// Apps send a connector key in different ways: a bearer header, a header named however that app likes,
// Basic auth, the address, or a query parameter. All of them are collected and checked.
function keysIn(req: Request, pathKey?: string) {
  const out: string[] = pathKey ? [pathKey] : [];
  for (const [, value] of req.headers) {
    const basic = /^Basic\s+(\S+)$/i.exec(value.trim());
    if (basic) out.push(...Buffer.from(basic[1], "base64").toString().split(":"));
    else out.push(value);
  }
  for (const [, value] of new URL(req.url).searchParams) out.push(value);
  return out;
}

export async function serve(req: Request, pathKey?: string) {
  const app = await whose(keysIn(req, pathKey));
  if (!app) {
    // Names only, never values: enough to see where an app tried to put its key.
    const query = [...new URL(req.url).searchParams.keys()].join(", ") || "none";
    console.warn(`[mcp] turned away a caller without a valid key. Headers: ${[...req.headers.keys()].join(", ")}. Query: ${query}`);
    return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }, 401);
  }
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
