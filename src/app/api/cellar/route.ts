import { addNote, dropNote, listNotes } from "@/lib/db";
import { Oops, guard } from "@/lib/http";

export async function GET(req: Request) {
  void req.url;
  return guard(async () => ({ notes: await listNotes() }));
}

export async function POST(req: Request) {
  const b = await req.json();
  return guard(async () => {
    const title = String(b.title ?? "").trim();
    const body = String(b.body ?? "").trim();
    if (!title || !body) throw new Oops(400, "Needs a title and a note.");
    return { note: await addNote(title, body) };
  });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  return guard(async () => {
    if (id) await dropNote(id);
    return { ok: true };
  });
}
