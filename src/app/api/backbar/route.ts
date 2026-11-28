import { guard } from "@/lib/http";
import { backbar, barState } from "@/lib/pour";

export const maxDuration = 120;

export async function POST(req: Request) {
  const b = await req.json();
  // Where the owner's browser really is: the sign-in needs to know if that's this computer or a hosted address.
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const origin = new URL(`${req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${host}`);
  return guard(async () => ({ result: await backbar(b, origin), state: await barState() }));
}
