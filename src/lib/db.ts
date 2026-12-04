// Storage. Supabase when SUPABASE_URL and a key are set; otherwise in memory (wiped on restart).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Finding, Meta, Msg, Verdict, Weighed } from "./round";

export type Message = Msg & { thread: string };
export type Thread = { id: string; title: string; preview: string | null; agents: string[]; pinned: boolean; created_at: string; updated_at: string };
export type Status = "queued" | "working" | "done" | "blocked";
export const STATUSES: Status[] = ["queued", "working", "done", "blocked"];
// acceptance: what "done" means for this job. blocked_by: the jobs that have to finish before this one starts.
// A job "needs you" while it has an open stop; that is read off the stop, so the two can never disagree.
export type Task = { id: string; agent_id: string; title: string; status: Status; note: string | null; acceptance: string[]; blocked_by: string[]; updated_at: string };
// A stop: an agent hit a decision that belongs to the owner, and asked instead of guessing. Answered ones are kept as the log.
export type StopDetail = { type: "question" | "failed"; round?: number; result?: string; reviews?: Weighed[] };
export type Stop = {
  id: string;
  kind: "job" | "proof";
  task: string | null; // the job on the Tab it belongs to, if any
  thread: string | null; // the conversation it belongs to, if any
  agent: string;
  title: string;
  happened: string;
  need: string;
  options: string[];
  recommend: string | null;
  why: string | null;
  detail: StopDetail | null;
  answer: string | null;
  took_recommended: boolean | null;
  asked_at: string;
  answered_at: string | null;
};
// One blind review from a proof round, kept for the scorecard.
export type ReviewRow = { id: string; thread: string; message: string | null; round: number; agent: string; via: string | null; model: string | null; verdict: Verdict; findings: Finding[]; created_at: string };
export type Note = { id: string; title: string; body: string; created_at: string };
export type Connection = {
  provider: string;
  mode: string; // key | account | byob | well | off | auto
  secret: string | null; // an API key, sealed. Account sign-ins keep their tokens in settings instead.
  hint: string | null;
  model: string | null;
  models: string[] | null;
  meta: { ok?: boolean; error?: string | null; account?: boolean; email?: string | null };
  updated_at: string;
};

type Table = "messages" | "threads" | "tasks" | "cellar" | "connections" | "settings" | "stops" | "reviews";
type Rec = Record<string, unknown>;
// none: a column that has to be empty (null).
type Q = { eq?: Rec; gte?: [string, string]; like?: [string, string]; among?: [string, string[]]; none?: string; order?: [string, boolean][]; limit?: number };
const KEY: Record<Table, string> = { messages: "id", threads: "id", tasks: "id", cellar: "id", connections: "provider", settings: "key", stops: "id", reviews: "id" };

let supa: SupabaseClient | null = null;
function client() {
  const url = process.env.SUPABASE_URL;
  // Either the service role key, or the publishable key plus SUPABASE_HUB_KEY
  // (the tables only let in requests that carry the right x-hub-key header).
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_KEY;
  if (!url || !key) return null;
  const hub = process.env.SUPABASE_HUB_KEY;
  supa ??= createClient(url, key, { auth: { persistSession: false }, global: hub ? { headers: { "x-hub-key": hub } } : undefined });
  return supa;
}

const g = globalThis as unknown as { __shelf?: Partial<Record<Table, Rec[]>> };
const mem = (g.__shelf ??= {}) as Record<Table, Rec[]>;
for (const t of Object.keys(KEY) as Table[]) mem[t] ??= [];
const hit = (r: Rec, eq: Rec) => Object.entries(eq).every(([k, v]) => r[k] === v);

export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
export const storageMode = () => (client() ? "supabase" : "memory");

async function find<T>(table: Table, q: Q = {}): Promise<T[]> {
  const db = client();
  if (db) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let s: any = db.from(table).select("*");
    for (const [k, v] of Object.entries(q.eq ?? {})) s = s.eq(k, v);
    if (q.gte) s = s.gte(...q.gte);
    if (q.like) s = s.ilike(q.like[0], `%${q.like[1]}%`);
    if (q.among) s = s.in(...q.among);
    if (q.none) s = s.is(q.none, null);
    for (const [col, asc] of q.order ?? []) s = s.order(col, { ascending: asc });
    if (q.limit) s = s.limit(q.limit);
    const { data, error } = await s;
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as T[];
  }
  const rows = mem[table].filter(
    (r) =>
      hit(r, q.eq ?? {}) &&
      (!q.gte || String(r[q.gte[0]]) >= q.gte[1]) &&
      (!q.like || String(r[q.like[0]] ?? "").toLowerCase().includes(q.like[1].toLowerCase())) &&
      (!q.among || q.among[1].includes(String(r[q.among[0]]))) &&
      (!q.none || r[q.none] == null),
  );
  rows.sort((a, b) => {
    for (const [col, asc] of q.order ?? []) {
      if (a[col] === b[col]) continue;
      return ((a[col] as string) > (b[col] as string) ? 1 : -1) * (asc ? 1 : -1);
    }
    return 0;
  });
  return (q.limit ? rows.slice(0, q.limit) : rows) as T[];
}

async function put<T extends object>(table: Table, row: T): Promise<T> {
  const db = client();
  if (db) {
    const { error } = await db.from(table).upsert(row, { onConflict: KEY[table] });
    if (error) throw new Error(`${table}: ${error.message}`);
    return row;
  }
  const k = KEY[table];
  const i = mem[table].findIndex((r) => r[k] === (row as Rec)[k]);
  if (i >= 0) mem[table][i] = row as Rec;
  else mem[table].push(row as Rec);
  return row;
}

async function drop(table: Table, eq: Rec) {
  const db = client();
  if (db) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let s: any = db.from(table).delete();
    for (const [k, v] of Object.entries(eq)) s = s.eq(k, v);
    const { error } = await s;
    if (error) throw new Error(`${table}: ${error.message}`);
  } else mem[table] = mem[table].filter((r) => !hit(r, eq));
}

// Messages
export const addMessage = (thread: string, author: string, content: string, meta: Meta | null = null) =>
  put<Message>("messages", { id: uid(), thread, author, content, meta, created_at: now() });
export const getMessages = async (thread: string, limit = 200) =>
  (await find<Message>("messages", { eq: { thread }, order: [["created_at", false]], limit })).reverse();
export const messagesSince = (iso: string) => find<Message>("messages", { gte: ["created_at", iso], order: [["created_at", true]], limit: 400 });
export const dropMessage = (id: string) => drop("messages", { id });
export const saveMessage = (m: Message) => put("messages", m);

// Conversations ("bottles"; finished ones show under Empties)
const recent: [string, boolean][] = [["pinned", false], ["updated_at", false]];
export const getThread = async (id: string) => (await find<Thread>("threads", { eq: { id }, limit: 1 }))[0] ?? null;
export const saveThread = (t: Thread) => put("threads", t);
export async function listThreads(q?: string): Promise<Thread[]> {
  if (!q) return find("threads", { order: recent, limit: 100 });
  const [byTitle, hits] = await Promise.all([
    find<Thread>("threads", { like: ["title", q], order: recent, limit: 50 }),
    find<Message>("messages", { like: ["content", q], order: [["created_at", false]], limit: 100 }),
  ]);
  const ids = [...new Set(hits.map((m) => m.thread))].filter((id) => !byTitle.some((t) => t.id === id));
  return [...byTitle, ...(ids.length ? await find<Thread>("threads", { among: ["id", ids], order: recent }) : [])];
}
export async function dropThread(id: string) {
  await drop("messages", { thread: id });
  await drop("threads", { id });
  // A question nobody answered goes with its conversation. Answered ones stay in the log.
  for (const s of await find<Stop>("stops", { eq: { thread: id }, none: "answered_at" })) await dropStop(s.id);
}

// The Tab
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const tidy = (t: Task): Task => ({ ...t, acceptance: list(t.acceptance), blocked_by: list(t.blocked_by) });
export const listTasks = async () => (await find<Task>("tasks", { order: [["updated_at", false]] })).map(tidy);
export const getTask = async (id: string) => (await find<Task>("tasks", { eq: { id }, limit: 1 })).map(tidy)[0] ?? null;
export const saveTask = (t: Partial<Task> & { agent_id: string; title: string }) =>
  put<Task>("tasks", {
    id: t.id ?? uid(),
    agent_id: t.agent_id,
    title: t.title,
    status: t.status ?? "queued",
    note: t.note ?? null,
    acceptance: list(t.acceptance),
    blocked_by: list(t.blocked_by),
    updated_at: now(),
  });
export async function dropTask(id: string) {
  await drop("tasks", { id });
  for (const s of await find<Stop>("stops", { eq: { task: id }, none: "answered_at" })) await dropStop(s.id);
}

// Stops: open ones wait on the owner, answered ones are the log.
export const listStops = (open?: boolean) => find<Stop>("stops", { ...(open ? { none: "answered_at" } : {}), order: [["asked_at", false]], limit: 300 });
export const getStop = async (id: string) => (await find<Stop>("stops", { eq: { id }, limit: 1 }))[0] ?? null;
export const saveStop = (s: Stop) => put("stops", s);
export const dropStop = (id: string) => drop("stops", { id });

// Reviews from proof rounds
export const listReviews = () => find<ReviewRow>("reviews", { order: [["created_at", false]], limit: 500 });
export const getReview = async (id: string) => (await find<ReviewRow>("reviews", { eq: { id }, limit: 1 }))[0] ?? null;
export const saveReview = (r: ReviewRow) => put("reviews", r);
export const dropReview = (id: string) => drop("reviews", { id });

// The Cellar
export const listNotes = () => find<Note>("cellar", { order: [["created_at", false]] });
export const addNote = (title: string, body: string) => put<Note>("cellar", { id: uid(), title, body, created_at: now() });
export const dropNote = (id: string) => drop("cellar", { id });

// The Back Bar: connections and settings
export const listConnections = () => find<Connection>("connections");
export const saveConnection = (c: Connection) => put("connections", { ...c, updated_at: now() });
export const dropConnection = (provider: string) => drop("connections", { provider });
export const getSettings = async () =>
  Object.fromEntries((await find<{ key: string; value: unknown }>("settings")).map((s) => [s.key, s.value])) as Rec;
export const setSetting = (key: string, value: unknown) => put("settings", { key, value, updated_at: now() });
export const dropSetting = (key: string) => drop("settings", { key });

// A short-lived lock, so two requests never renew the same sign-in at the same moment.
// Returns false while someone else holds it; a lock older than ttlMs is treated as abandoned.
export async function lock(name: string, ttlMs = 30_000): Promise<boolean> {
  const row = { key: `lock:${name}`, value: true, updated_at: now() };
  const db = client();
  if (!db) {
    const held = mem.settings.find((r) => r.key === row.key);
    if (held && Date.now() - Date.parse(String(held.updated_at)) < ttlMs) return false;
    mem.settings = [...mem.settings.filter((r) => r.key !== row.key), row];
    return true;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await db.from("settings").insert(row);
    if (!error) return true;
    if (error.code !== "23505") throw new Error(`settings: ${error.message}`);
    await db.from("settings").delete().eq("key", row.key).lt("updated_at", new Date(Date.now() - ttlMs).toISOString());
  }
  return false;
}
export const unlock = (name: string) => dropSetting(`lock:${name}`);
