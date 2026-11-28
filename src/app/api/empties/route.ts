import { dropThread, getThread, listThreads, saveThread } from "@/lib/db";
import { Oops, guard } from "@/lib/http";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim();
  return guard(async () => ({ threads: await listThreads(q || undefined) }));
}

export async function POST(req: Request) {
  const b = await req.json();
  return guard(async () => {
    const t = await getThread(String(b.id));
    if (!t) throw new Oops(404, "That one's already gone.");
    if (b.action === "delete") await dropThread(t.id);
    else if (b.action === "pin") await saveThread({ ...t, pinned: !!b.pinned });
    else if (b.action === "rename") {
      const title = String(b.title ?? "").trim().slice(0, 120);
      if (!title) throw new Oops(400, "Give it a name.");
      await saveThread({ ...t, title });
    } else throw new Oops(400, "Unknown request.");
    return { ok: true };
  });
}
