// An AI app's way in: a remote MCP endpoint, added in that app as a custom connector.
// It checks the app's own key (the Back Bar shows it to the owner), so the hub password isn't involved.
import { notOffered, serve } from "@/lib/mcp-http";

export const maxDuration = 60;
export const POST = (req: Request) => serve(req, req.headers.get("authorization"));
export const GET = notOffered;
export const DELETE = notOffered;
