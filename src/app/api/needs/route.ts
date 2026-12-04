// Your Round: what is waiting on the owner, and the owner's answers.
import { connection } from "next/server";
import { resolveStop } from "@/lib/bar";
import { Oops, guard } from "@/lib/http";
import { mark, needs, scorecard } from "@/lib/needs";

export const maxDuration = 60;

export async function GET(req: Request) {
  await connection(); // read at request time, never cached at build
  const brief = new URL(req.url).searchParams.get("count") === "1";
  return guard(async () => (brief ? { count: (await needs()).count } : { ...(await needs()), score: await scorecard() }));
}

export async function POST(req: Request) {
  const b = await req.json();
  return guard(async () => {
    if (b.action === "answer") return resolveStop(String(b.id ?? ""), String(b.answer ?? ""));
    if (b.action === "mark") return mark(String(b.review ?? ""), Number(b.index), b.mark);
    throw new Oops(400, "Unknown request.");
  });
}
