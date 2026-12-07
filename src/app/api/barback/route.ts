// The Barback's way in: the program on the owner's computer that drives AI websites for BYOB orders.
// It checks the Barback's own key (the Back Bar shows it), so the hub password isn't involved.
import { barback, isBarback } from "@/lib/barback";
import { guard } from "@/lib/http";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (!(await isBarback(req.headers.get("authorization")))) return Response.json({ error: "That isn't the Barback's key." }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  return guard(() => barback(b));
}
