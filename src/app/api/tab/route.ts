import { getAgent } from "@/lib/agents";
import { dropTask, listTasks, saveTask } from "@/lib/db";
import { Oops, guard } from "@/lib/http";

export async function GET(req: Request) {
  void req.url;
  return guard(async () => ({ tasks: await listTasks() }));
}

export async function POST(req: Request) {
  const b = await req.json();
  return guard(async () => {
    const title = String(b.title ?? "").trim();
    if (!getAgent(b.agent_id) || !title) throw new Oops(400, "Needs an agent and a title.");
    const status = ["queued", "working", "done", "blocked"].includes(b.status) ? b.status : undefined;
    return { task: await saveTask({ id: b.id, agent_id: b.agent_id, note: b.note, title, status }) };
  });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  return guard(async () => {
    if (id) await dropTask(id);
    return { ok: true };
  });
}
