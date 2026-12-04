import { getAgent } from "@/lib/agents";
import { STATUSES, dropTask, getTask, listStops, listTasks, saveTask, type Status } from "@/lib/db";
import { Oops, guard } from "@/lib/http";
import { moot } from "@/lib/needs";

const strings = (v: unknown, max: number, len: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim().slice(0, len)).filter(Boolean))].slice(0, max);

export async function GET(req: Request) {
  void req.url;
  // The questions asked on each job ride along, so the Tab can show what was asked and what was answered.
  return guard(async () => ({ tasks: await listTasks(), stops: (await listStops()).filter((s) => s.task) }));
}

// Add a line, or change one. A change sends only what changed; everything else on the job is kept.
export async function POST(req: Request) {
  const b = await req.json();
  return guard(async () => {
    const had = b.id ? await getTask(String(b.id)) : null;
    if (b.id && !had) throw new Oops(404, "That line's already gone.");
    const agent_id = had?.agent_id ?? String(b.agent_id ?? "");
    const title = (b.title === undefined ? (had?.title ?? "") : String(b.title)).trim().slice(0, 200);
    if (!getAgent(agent_id) || !title) throw new Oops(400, "Needs an agent and a title.");
    const status: Status = STATUSES.includes(b.status) ? b.status : (had?.status ?? "queued");
    const all = await listTasks();
    const id = had?.id;
    // A job can't wait on one that already waits on it, directly or down the line: neither could ever start.
    const leadsTo = (from: string, target: string, seen = new Set<string>()): boolean => {
      if (from === target) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return (all.find((t) => t.id === from)?.blocked_by ?? []).some((x) => leadsTo(x, target, seen));
    };
    const blocked_by =
      b.blocked_by === undefined ? (had?.blocked_by ?? []) : strings(b.blocked_by, 12, 80).filter((x) => all.some((t) => t.id === x) && !(id && leadsTo(x, id)));
    const task = await saveTask({
      id,
      agent_id,
      title,
      status,
      note: b.note === undefined ? (had?.note ?? null) : String(b.note ?? "").slice(0, 40000) || null,
      acceptance: b.acceptance === undefined ? (had?.acceptance ?? []) : strings(b.acceptance, 12, 300),
      blocked_by,
    });
    // A job that needs you sits as blocked with a question open on it. Moving it along by hand settles the
    // question without an answer.
    if (had && STATUSES.includes(b.status) && status !== "blocked") await moot({ task: task.id }, `no answer: set to ${status} by hand`);
    return { task };
  });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  return guard(async () => {
    if (id) await dropTask(id);
    return { ok: true };
  });
}
