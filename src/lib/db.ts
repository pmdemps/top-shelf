// Storage. Supabase when SUPABASE_URL and a key are set; otherwise in memory (wiped on restart).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Meta, Msg } from "./round";

export type Message = Msg & { thread: string };
export type Thread = { id: string; title: string; preview: string | null; agents: string[]; pinned: boolean; created_at: string; updated_at: string };
export type Task = { id: string; agent_id: string; title: string; status: "queued" | "working" | "done" | "blocked"; note: string | null; updated_at: string };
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

type Table = "messages" | "threads" | "tasks" | "cellar" | "connections" | "settings";
type Rec = Record<string, unknown>;
type Q = { eq?: Rec; gte?: [string, string]; like?: [string, string]; among?: [string, string[]]; order?: [string, boolean][]; limit?: number };
const KEY: Record<Table, string> = { messages: "id", threads: "id", tasks: "id", cellar: "id", connections: "provider", settings: "key" };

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

const g = globalThis as unknown as { __shelf?: Record<Table, Rec[]> };
const mem = (g.__shelf ??= { messages: [], threads: [], tasks: [], cellar: [], connections: [], settings: [] });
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
      (!q.among || q.among[1].includes(String(r[q.among[0]]))),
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
}

// The Tab
export const listTasks = () => find<Task>("tasks", { order: [["updated_at", false]] });
export const saveTask = (t: Partial<Task> & { agent_id: string; title: string }) =>
  put<Task>("tasks", { id: t.id ?? uid(), agent_id: t.agent_id, title: t.title, status: t.status ?? "queued", note: t.note ?? null, updated_at: now() });
export const dropTask = (id: string) => drop("tasks", { id });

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
