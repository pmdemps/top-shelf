// Your Round: everything that is waiting on the owner. Stops (an agent asked instead of guessing), jobs that
// went quiet, and the scorecard that says which reviewers earn their keep.
import { getAgent } from "./agents";
import * as db from "./db";
import type { ReviewRow, Stop, StopDetail, Task } from "./db";
import { Oops } from "./http";
import type { Finding } from "./round";

// A job marked "working" that nobody has touched for this long shows up as gone quiet.
const hours = Number(process.env.STALE_HOURS);
export const STALE_MS = (hours > 0 ? hours : 24) * 3_600_000;
const flat = (t: string) => t.toLowerCase().replace(/\W+/g, " ").trim();
const cut = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export type Ask = {
  kind: Stop["kind"];
  task?: string | null;
  thread?: string | null;
  agent: string;
  title: string;
  happened: string;
  need: string;
  options: string[];
  recommend?: string | null;
  why?: string | null;
  detail?: StopDetail | null;
};

// Raise a stop. A job or a conversation has one open question at a time, so a newer one replaces the older.
export async function raise(a: Ask): Promise<Stop> {
  const options = [...new Set(a.options.map((o) => cut(o, 300)).filter(Boolean))].slice(0, 4);
  const want = cut(a.recommend, 300);
  // The recommendation has to be one of the options, word for word, so one tap can take it.
  const recommend = want ? (options.find((o) => flat(o) === flat(want)) ?? (options.length ? null : want)) : null;
  for (const s of await db.listStops(true)) if ((a.task && s.task === a.task) || (a.thread && s.thread === a.thread)) await db.dropStop(s.id);
  const stop: Stop = {
    id: db.uid(),
    kind: a.kind,
    task: a.task ?? null,
    thread: a.thread ?? null,
    agent: a.agent,
    title: cut(a.title, 200) || "Untitled",
    happened: cut(a.happened, 2000),
    need: cut(a.need, 2000) || "A decision.",
    options,
    recommend,
    why: cut(a.why, 1000) || null,
    detail: a.detail ?? null,
    answer: null,
    took_recommended: null,
    asked_at: db.now(),
    answered_at: null,
  };
  await db.saveStop(stop);
  // The job sits as blocked while it waits. With the open stop on it, it shows everywhere as "needs you".
  if (stop.task) {
    const t = await db.getTask(stop.task);
    if (t && t.status !== "done") await db.saveTask({ ...t, status: "blocked" });
  }
  return stop;
}

// The owner answered. The stop goes into the log, and the job it held up goes back to work.
export async function settle(id: string, answer: string): Promise<Stop> {
  const s = await db.getStop(id);
  if (!s) throw new Oops(404, "That one's already gone.");
  if (s.answered_at) throw new Oops(409, "That one's already answered.");
  const text = cut(answer, 4000);
  if (!text) throw new Oops(400, "Say something first.");
  const done: Stop = { ...s, answer: text, took_recommended: s.recommend ? flat(text) === flat(s.recommend) : null, answered_at: db.now() };
  await db.saveStop(done);
  await release(s.task);
  return done;
}
// Puts a job that was waiting on the owner back to work.
export async function release(task: string | null) {
  const t = task ? await db.getTask(task) : null;
  if (t && t.status === "blocked") await db.saveTask({ ...t, status: "working" });
}
// The jobs that are waiting on the owner right now: the ones with an open stop.
export const waitingJobs = async () => new Set((await db.listStops(true)).flatMap((s) => (s.task ? [s.task] : [])));

// Close the open questions on a job or a conversation without an answer, because things moved on.
export async function moot(where: { task?: string; thread?: string }, why: string) {
  for (const s of await db.listStops(true)) {
    if (!((where.task && s.task === where.task) || (where.thread && s.thread === where.thread))) continue;
    await db.saveStop({ ...s, answer: `(${why})`, took_recommended: null, answered_at: db.now() });
    if (s.task && s.task !== where.task) await release(s.task);
  }
}

const stale = (tasks: Task[]) => tasks.filter((t) => t.status === "working" && Date.now() - Date.parse(t.updated_at) > STALE_MS);

export async function needs() {
  const [open, tasks] = await Promise.all([db.listStops(true), db.listTasks()]);
  // A question whose job has since been removed has nobody left to answer to.
  const stops = open.filter((s) => !s.task || s.kind === "proof" || tasks.some((t) => t.id === s.task)).reverse();
  const quiet = stale(tasks);
  return { stops, stale: quiet, count: stops.length + quiet.length };
}
export const needsCount = async () => (await needs()).count;

// The top of the daily brief: what is waiting, in plain lines.
export async function needsLines() {
  const { stops, stale: quiet } = await needs();
  const name = (id: string) => getAgent(id)?.name ?? id;
  return [
    ...stops.map((s) => `- ${name(s.agent)}, "${s.title}": ${s.need}${s.recommend ? ` Recommends: ${s.recommend}.` : ""}`),
    ...quiet.map((t) => `- ${name(t.agent_id)}, "${t.title}": marked working, but no update for ${Math.floor((Date.now() - Date.parse(t.updated_at)) / 3_600_000)} hours.`),
  ];
}

// --- The scorecard ---------------------------------------------------------------

// Mark one finding as a real catch or as noise. The mark is kept on the review and on the count that shows it.
export async function mark(reviewId: string, index: number, value: unknown) {
  const r = await db.getReview(reviewId);
  if (!r || !r.findings[index]) throw new Oops(404, "No such finding.");
  const m: Finding["mark"] = value === "real" || value === "noise" ? value : null;
  const findings: Finding[] = r.findings.map((f, n) => (n === index ? { ...f, mark: m } : f));
  await db.saveReview({ ...r, findings });
  const tally = (await db.getMessages(r.thread, 200)).find((x) => x.meta?.step?.reviews?.some((w) => w.id === r.id));
  if (tally?.meta?.step?.reviews)
    await db.saveMessage({ ...tally, meta: { ...tally.meta, step: { ...tally.meta.step, reviews: tally.meta.step.reviews.map((w) => (w.id === r.id ? { ...w, findings } : w)) } } });
  return { ok: true };
}

export type Score = { agent: string; reviews: number; pass: number; fail: number; none: number; findings: number; real: number; noise: number };

export async function scorecard() {
  const [rows, log] = await Promise.all([db.listReviews(), db.listStops()]);
  const by = new Map<string, Score>();
  for (const r of rows as ReviewRow[]) {
    const s = by.get(r.agent) ?? { agent: r.agent, reviews: 0, pass: 0, fail: 0, none: 0, findings: 0, real: 0, noise: 0 };
    s.reviews++;
    s[r.verdict]++;
    for (const f of r.findings ?? []) {
      s.findings++;
      if (f.mark === "real") s.real++;
      if (f.mark === "noise") s.noise++;
    }
    by.set(r.agent, s);
  }
  // Only stops a person really answered count: one that was closed because things moved on says nothing.
  const answered = log.filter((s) => s.answered_at && s.answer && !/^\(.*\)$/.test(s.answer));
  const offered = answered.filter((s) => s.took_recommended !== null);
  const minutes = answered.map((s) => (Date.parse(s.answered_at!) - Date.parse(s.asked_at)) / 60_000).sort((a, b) => a - b);
  return {
    reviewers: [...by.values()].sort((a, b) => b.reviews - a.reviews),
    stops: {
      answered: answered.length,
      offered: offered.length,
      took: offered.filter((s) => s.took_recommended).length,
      median_minutes: minutes.length ? Math.round(minutes[Math.floor((minutes.length - 1) / 2)]) : null,
    },
  };
}
