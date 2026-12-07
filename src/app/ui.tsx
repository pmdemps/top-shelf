"use client";
// Shared bits for the screens: types, the fetch helper, markdown, small formatters.
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Finding, Msg, Weighed } from "@/lib/round";

export type { Finding, Msg, Weighed };
export type PourInfo = { kind: "direct" | "gateway" | "byob" | "off" | "locked"; provider?: string; model?: string; well?: boolean; plan?: boolean };
export type AgentInfo = { id: string; name: string; provider: string; role: string; tagline: string; notes: string; pour: PourInfo };
export type ProviderInfo = {
  id: string;
  name: string;
  maker: string;
  app: string;
  keyUrl?: string;
  keyNote?: string;
  free?: boolean;
  block?: string;
  formUrl?: string;
  agents: string[];
  mode: string;
  hint: string | null;
  model: string | null;
  models: string[];
  ok: boolean | null;
  error: string | null;
  account: boolean;
  email: string | null;
};
export type BarState = {
  storage: string;
  agents: AgentInfo[];
  providers: ProviderInfo[];
  gateway: boolean;
  well: string | null;
  wellNow: PourInfo | null;
  house: boolean;
  museSeen: string | null;
  connectorSeen: Record<string, string | null>;
  barback?: { online: boolean; seen: string | null; on: Record<string, boolean>; sites: Record<string, { ok: boolean; note?: string | null; at?: string }> };
  source: string | null;
  needs?: number;
};
export type Task = { id: string; agent_id: string; title: string; status: string; note: string | null; acceptance: string[]; blocked_by: string[]; updated_at: string };
export type Stop = {
  id: string;
  kind: "job" | "proof";
  task: string | null;
  thread: string | null;
  agent: string;
  title: string;
  happened: string;
  need: string;
  options: string[];
  recommend: string | null;
  why: string | null;
  detail: { type: "question" | "failed"; round?: number; result?: string; reviews?: Weighed[] } | null;
  answer: string | null;
  took_recommended: boolean | null;
  asked_at: string;
  answered_at: string | null;
};
// What the Bar is handed when a job is sent over from the Tab to be proved.
export type Seed = { text: string; acceptance: string; job: string; title: string };
export type Thread = { id: string; title: string; preview: string | null; agents: string[]; pinned: boolean; created_at: string; updated_at: string };
export type Go = (room: string, focus?: string) => void;
// Open a conversation at the Bar; with run, pour whatever its round still owes.
export type Open = (id: string | null, stay?: boolean, run?: boolean) => void;

export async function api<T>(url: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch(
    url,
    body === undefined ? { method: method ?? "GET" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  if (r.status === 401) {
    window.location.assign("/login");
    throw new Error("Not logged in.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status}).`);
  return j as T;
}

export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const short = (model?: string | null) => (model ?? "").split("/").pop() ?? "";

// How a reply was poured, in plain words.
export function pourLabel(m: Msg) {
  const model = short(m.meta?.model);
  switch (m.meta?.pour) {
    case "top":
      return model;
    case "plan":
      return `${model}, ChatGPT plan`;
    case "house":
      return `${model}, house account`;
    case "well":
      return `well pour, ${model}`;
    case "byob":
      return "BYOB";
    case "app":
      return `from the ${m.meta?.app ?? "Claude"} app${m.meta?.model ? `, ${m.meta.model}` : ""}`;
    case "barback":
      return `${m.meta?.app ?? "its"} website, carried by the Barback`;
    case "tally":
      return "counted by the hub, no AI asked";
    case "error":
      return "couldn't pour";
    default:
      return "";
  }
}

// What's on the clipboard, or nothing if the browser won't say.
export async function readClip() {
  try {
    return ((await navigator.clipboard?.readText?.()) ?? "").trim();
  } catch {
    return "";
  }
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function Md({ children }: { children: string }) {
  return (
    <div className="md">
      <Markdown
        remarkPlugins={[gfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {children}
      </Markdown>
    </div>
  );
}
