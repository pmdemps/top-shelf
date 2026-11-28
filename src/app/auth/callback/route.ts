// Where ChatGPT sends the browser back when the hub runs on the owner's own computer.
// (A hosted hub can't be reached this way, so there the owner pastes the address back instead.)
import { NextResponse } from "next/server";
import { finish } from "@/lib/siwc";

export async function GET(req: Request) {
  const url = new URL(req.url);
  let from: string;
  try {
    from = (await finish(url.search)).from;
  } catch (e) {
    return new Response(`${(e as Error).message}\n\nGo back to Top Shelf and start the sign-in again.`, { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return NextResponse.redirect(new URL("/#backbar:chatgpt", from));
}
