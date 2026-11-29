// The same endpoint with the app's key in the address, for connector forms that only take an address.
import { notOffered, serve } from "@/lib/mcp-http";

export const maxDuration = 60;
export const POST = async (req: Request, ctx: { params: Promise<{ key: string }> }) => serve(req, (await ctx.params).key);
export const GET = notOffered;
export const DELETE = notOffered;
