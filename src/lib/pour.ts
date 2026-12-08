/* eslint-disable @typescript-eslint/no-explicit-any */
// The pouring engine: decides how each agent gets its answer, and talks to each AI company's API.
import { AsyncLocalStorage } from "node:async_hooks";
import { generateText } from "ai";
import { AGENTS, HOUSE_GATEWAY, PROVIDERS, WELL_GATEWAY, type Agent, type ProviderId } from "./agents";
import { dropConnection, getSettings, listConnections, saveConnection, setSetting, storageMode, type Connection } from "./db";
import { Oops } from "./http";
import { begin, complete, finish, planAsk, prepare, refused, signOut, sourceUrl } from "./siwc";
import { APPS, connectorToken, resetConnector } from "./mcp";
import { needsCount } from "./needs";
import { WEB, barbackState, barbackToken, resetBarback } from "./barback";
import { seal, unseal } from "./vault";

const MAX_OUT = Number(process.env.MAX_OUTPUT_TOKENS ?? 4096);
// How long one model gets to answer a pour before the next one is tried.
const TRY_FIRST_MS = Number(process.env.POUR_TRY_MS ?? 60_000);
const TRY_NEXT_MS = Math.round(TRY_FIRST_MS / 2);
// The *_BASE_URL overrides exist for tests and proxies.
const base = (env: string, url: string) => (process.env[env] ?? url).replace(/\/$/, "");

// A pour can set a tighter limit for every request it makes, so a model that hangs gets cut off and the
// next one gets a turn, instead of the whole round sitting there for minutes.
const limit = new AsyncLocalStorage<AbortSignal>();

async function call(url: string, init: RequestInit = {}) {
  const tight = limit.getStore();
  const res = await fetch(url, { ...init, signal: tight ? AbortSignal.any([tight, AbortSignal.timeout(100_000)]) : AbortSignal.timeout(100_000) });
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok) throw new Error(`${res.status} ${String(body?.error?.message ?? body?.message ?? text).slice(0, 300)}`);
  return body;
}
const post = (headers: Record<string, string>, body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

type Api = {
  keep: RegExp; // which listed models are chat models
  skip: RegExp;
  prefer: string[]; // first match wins; newer names fall through to whatever the key lists
  last?: RegExp; // models that are never picked automatically, only by hand
  list: (key: string) => Promise<string[]>;
  ask: (key: string, model: string, system: string, prompt: string) => Promise<string>;
};

// xAI and Meta both speak OpenAI's chat-completions format.
const compat = (env: string, url: string): Pick<Api, "list" | "ask"> => ({
  list: async (key) => {
    const j = await call(`${base(env, url)}/models`, { headers: { authorization: `Bearer ${key}` } });
    return (j.data ?? j.models ?? []).map((m: any) => String(m.id ?? m.name));
  },
  ask: async (key, model, system, prompt) => {
    const j = await call(
      `${base(env, url)}/chat/completions`,
      post({ authorization: `Bearer ${key}` }, { model, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
    );
    const c = j.choices?.[0]?.message?.content;
    return typeof c === "string" ? c : (c ?? []).map((p: any) => p.text ?? "").join("");
  },
});

const API: Partial<Record<ProviderId, Api>> = {
  chatgpt: {
    keep: /^(gpt|o\d|chatgpt)/,
    skip: /audio|realtime|transcri|tts|image|embed|moderat|search|codex|instruct|computer|research/i,
    prefer: ["gpt-6-astra", "gpt-6", "gpt-5.5", "gpt-5"],
    list: async (key) => {
      const j = await call(`${base("OPENAI_BASE_URL", "https://api.openai.com/v1")}/models`, { headers: { authorization: `Bearer ${key}` } });
      return [...j.data].sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => m.id);
    },
    ask: async (key, model, system, prompt) => {
      const j = await call(
        `${base("OPENAI_BASE_URL", "https://api.openai.com/v1")}/responses`,
        post({ authorization: `Bearer ${key}` }, { model, instructions: system, input: prompt, max_output_tokens: MAX_OUT * 2 }),
      );
      return (j.output ?? [])
        .flatMap((o: any) => (o.type === "message" ? o.content : []))
        .filter((c: any) => c.type === "output_text")
        .map((c: any) => c.text)
        .join("");
    },
  },
  claude: {
    keep: /^claude/,
    skip: /^$/,
    prefer: ["claude-opus-5-5", "claude-opus", "claude-sonnet"],
    list: async (key) => {
      const j = await call(`${base("ANTHROPIC_BASE_URL", "https://api.anthropic.com/v1")}/models?limit=100`, {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      });
      return j.data.map((m: any) => m.id);
    },
    ask: async (key, model, system, prompt) => {
      const j = await call(
        `${base("ANTHROPIC_BASE_URL", "https://api.anthropic.com/v1")}/messages`,
        post({ "x-api-key": key, "anthropic-version": "2023-06-01" }, { model, max_tokens: MAX_OUT, system, messages: [{ role: "user", content: prompt }] }),
      );
      return (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    },
  },
  gemini: {
    keep: /^gemini/,
    skip: /lite|image|tts|live|embed|audio|robotics|computer/i,
    // Flash models are the ones on Google's free tier.
    prefer: ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-flash-latest"],
    list: async (key) => {
      const j = await call(`${base("GOOGLE_BASE_URL", "https://generativelanguage.googleapis.com/v1beta")}/models?pageSize=200`, {
        headers: { "x-goog-api-key": key },
      });
      return (j.models ?? [])
        .filter((m: any) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m: any) => String(m.name).replace(/^models\//, ""));
    },
    ask: async (key, model, system, prompt) => {
      const j = await call(
        `${base("GOOGLE_BASE_URL", "https://generativelanguage.googleapis.com/v1beta")}/models/${model}:generateContent`,
        post(
          { "x-goog-api-key": key },
          {
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: MAX_OUT * 2 },
          },
        ),
      );
      return (j.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("");
    },
  },
  grok: {
    keep: /^grok/,
    skip: /image|imagine|vision|video|multi-agent|code/i,
    prefer: ["grok-4.7", "grok-4.6", "grok-4.5", "grok-4"],
    ...compat("XAI_BASE_URL", "https://api.x.ai/v1"),
  },
  muse: {
    keep: /^muse/,
    skip: /image|voice|transcri|glimmer|embed/i,
    // Spark is the model the Muse app runs on.
    prefer: ["muse-spark-1.3", "muse-spark"],
    // Contributor models cost less because Meta trains on the chats.
    last: /contributor/,
    ...compat("META_BASE_URL", "https://api.meta.ai/v1"),
  },
};

function shortlist(p: ProviderId, ids: string[]) {
  const api = API[p]!;
  const ok = ids.filter((id) => api.keep.test(id) && !api.skip.test(id));
  const ranked = api.prefer.flatMap((want) => ok.filter((id) => id === want || id.startsWith(want)).sort((a, b) => a.length - b.length));
  const all = [...new Set([...ranked, ...ok])];
  const held = (id: string) => !!api.last?.test(id);
  return [...all.filter((id) => !held(id)), ...all.filter(held)];
}

// Busy, not broken: the model is swamped, over its limit for the moment, or too slow to answer.
// The key is fine, so the next model down gets a turn and the key isn't marked as failing.
const transient = (e: unknown) => {
  const raw = String((e as Error)?.message ?? e);
  return /^(408|429|500|502|503|504|529)\b|overloaded|high demand|unavailable|timeout|timed out|aborted/i.test(raw) && !/credit|billing|balance|insufficient_quota|payment/i.test(raw);
};
const within = <T>(ms: number, job: Promise<T>) =>
  Promise.race([job, new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout: no answer in time")), ms))]);

// Turn a provider error into something a person can act on, keeping the original underneath.
export function explain(e: unknown) {
  if ((e as { friendly?: boolean })?.friendly) return String((e as Error).message); // already in plain words
  const raw = String((e as Error)?.message ?? e).replace(/\x1b\[[0-9;]*m/g, "").trim();
  const why = /credit card/i.test(raw)
    ? "The house account needs a card on file at Vercel."
    : /AI Gateway/i.test(raw)
      ? "The house account isn't set up here."
      : /^401|api key|unauthenticated|unauthorized/i.test(raw)
      ? "That key was rejected."
      : /^(503|529)\b|overloaded|high demand/i.test(raw)
        ? "That AI is swamped right now. Try again in a minute."
      : /^402|^429|quota|credit|billing|balance|rate.?limit|exhausted/i.test(raw)
        ? "Out of credits, or over the limit for now."
        : /timeout|aborted/i.test(raw)
          ? "It took too long to answer."
          : "";
  return [why, raw.slice(0, 400)].filter(Boolean).join("\n\n");
}

// --- Who pours what ---------------------------------------------------------

export type Ctx = { conns: Partial<Record<ProviderId, Connection>>; settings: Record<string, unknown> };
// direct: the AI company's API with the saved key. gateway: the Vercel house account.
// well: true means another AI is standing in for this agent's own. plan: true means a ChatGPT sign-in, not a key.
export type Pour = { kind: "direct" | "gateway" | "byob" | "off" | "locked"; provider?: ProviderId; model?: string; well?: boolean; plan?: boolean };

export async function loadCtx(): Promise<Ctx> {
  const [rows, settings] = await Promise.all([listConnections(), getSettings()]);
  return { conns: Object.fromEntries(rows.map((c) => [c.provider, c])), settings };
}

// Can this connection answer on its own: a saved key, or a ChatGPT sign-in?
const keyed = (c?: Connection) => !!c && !!c.model && ((c.mode === "key" && !!c.secret) || (c.mode === "account" && !!c.meta?.account));
const direct = (provider: ProviderId, c: Connection, extra: Partial<Pour> = {}): Pour => ({ kind: "direct", provider, model: c.model!, ...(c.mode === "account" ? { plan: true } : {}), ...extra });
const ORDER: ProviderId[] = ["gemini", "muse", "chatgpt", "grok", "claude"]; // cheapest first

export function well(ctx: Ctx): Pour | null {
  for (const p of [ctx.settings.well as ProviderId, ...ORDER])
    if (p && keyed(ctx.conns[p])) return direct(p, ctx.conns[p]!, { well: true });
  return ctx.settings.gateway === true ? { kind: "gateway", model: WELL_GATEWAY, well: true } : null;
}

// The model behind the Bartender and Last Call: the best one that can run on its own.
export function house(ctx: Ctx): Pour | null {
  for (const p of ["claude", "chatgpt", "gemini", "grok", "muse"] as ProviderId[]) if (keyed(ctx.conns[p])) return direct(p, ctx.conns[p]!);
  return ctx.settings.gateway === true ? { kind: "gateway", model: HOUSE_GATEWAY } : null;
}

export function resolve(agent: Agent, ctx: Ctx): Pour {
  const c = ctx.conns[agent.provider];
  const mode = c?.mode ?? "auto";
  if ((mode === "key" || mode === "account") && keyed(c)) return direct(agent.provider, c!);
  if (mode === "byob") return { kind: "byob" };
  if (mode === "off") return { kind: "off" };
  if (mode === "well") return well(ctx) ?? { kind: "locked" };
  if (ctx.settings.gateway === true && agent.gateway) return { kind: "gateway", model: agent.gateway };
  return { kind: "locked" };
}

export async function pour(p: Pour, ctx: Ctx, system: string, prompt: string) {
  let text: string;
  if (p.kind === "direct" && p.plan) text = await planAsk(p.model!, system, prompt);
  else if (p.kind === "direct") {
    const c = ctx.conns[p.provider!]!;
    const key = await unseal(c.secret!);
    // When the chosen model is swamped or hangs, the next two on the key's list get a turn. p.model ends up
    // naming whichever one answered, so the reply is labelled with the truth. The first try gets a minute,
    // the backups half that, so the worst case is two minutes, not five.
    const list = c.models ?? [];
    const line = [p.model!, ...list.slice(list.indexOf(p.model!) + 1).slice(0, 2)];
    for (let n = 0; ; n++) {
      const m = line.shift()!;
      try {
        text = await limit.run(AbortSignal.timeout(n ? TRY_NEXT_MS : TRY_FIRST_MS), () => API[p.provider!]!.ask(key, m, system, prompt));
        p.model = m;
        break;
      } catch (e) {
        if (!line.length || !transient(e)) throw e;
      }
    }
  } else if (p.kind === "gateway") text = (await generateText({ model: p.model!, system, prompt, maxOutputTokens: MAX_OUT })).text;
  else throw new Error("Nothing is stocked to pour from.");
  if (!text.trim()) throw new Error("The reply came back empty.");
  return text.trim();
}

// --- The Back Bar -----------------------------------------------------------

export async function barState() {
  const ctx = await loadCtx();
  return {
    storage: storageMode(),
    agents: AGENTS.map((a) => ({ id: a.id, name: a.name, provider: a.provider, role: a.role, tagline: a.tagline, notes: a.notes, pour: resolve(a, ctx) })),
    providers: (Object.keys(PROVIDERS) as ProviderId[]).map((id) => {
      const c = ctx.conns[id];
      return {
        id,
        ...PROVIDERS[id],
        agents: AGENTS.filter((a) => a.provider === id).map((a) => a.name),
        mode: c?.mode ?? "auto",
        hint: c?.hint ?? null,
        model: c?.model ?? null,
        models: c?.models ?? [],
        ok: c?.meta?.ok ?? null,
        error: c?.meta?.error ?? null,
        account: !!c?.meta?.account,
        email: c?.meta?.email ?? null,
      };
    }),
    source: sourceUrl(),
    gateway: ctx.settings.gateway === true,
    well: (ctx.settings.well as string) ?? null,
    wellNow: well(ctx),
    house: !!house(ctx),
    onboarded: ctx.settings.onboarded === true,
    museSeen: (ctx.settings.muse_seen as string) ?? null,
    connectorSeen: Object.fromEntries(APPS.map((p) => [p, (ctx.settings[`connector_seen:${p}`] as string) ?? null])),
    barback: await barbackState(ctx.settings),
    // How much is waiting on the owner. A hub whose database predates Your Round still has to open, so a miss counts as none.
    needs: await needsCount().catch(() => 0),
  };
}

// Paste a key: check it, pick the best model it can actually run, and store it encrypted.
async function stock(provider: ProviderId, raw: string) {
  const api = API[provider];
  if (!api) throw new Oops(400, `${PROVIDERS[provider].name} has no API to key into.`);
  const key = raw.trim();
  if (key.length < 12 || /\s/.test(key)) throw new Oops(400, "That doesn't look like a full key.");
  let ids: string[];
  try {
    ids = await api.list(key);
  } catch (e) {
    throw new Oops(400, explain(e));
  }
  if (provider === "chatgpt") await signOut(); // a key replaces a ChatGPT sign-in
  const options = shortlist(provider, ids);
  let model: string | null = null;
  let error: string | null = options.length ? null : "This key doesn't list any chat models.";
  let hard = !options.length;
  for (const m of options.slice(0, 3)) {
    try {
      await within(40_000, api.ask(key, m, "Reply with one word.", "Say: ready"));
      model = m;
      error = null;
      break;
    } catch (e) {
      error = explain(e);
      if (!transient(e)) hard = true;
    }
  }
  // A key that lists its models is a good key. If every test pour was only busy or slow, stock it anyway
  // rather than making its owner wait: the bar falls back to the next model when one is swamped.
  const fine = !!model || !hard;
  if (fine) error = null;
  await saveConnection({ provider, mode: "key", secret: await seal(key), hint: key.slice(-4), model: model ?? options[0] ?? null, models: options.slice(0, 40), meta: { ok: fine, error }, updated_at: "" });
  return { ok: fine, model: model ?? options[0] ?? null, error };
}

async function testPour(provider: ProviderId) {
  const ctx = await loadCtx();
  const agent = AGENTS.find((a) => a.provider === provider)!;
  const p = resolve(agent, ctx);
  const c = ctx.conns[provider];
  try {
    const text = await pour(p, ctx, `You are ${agent.name}. Reply in five words or fewer.`, "Say you're ready to pour.");
    if (c && (c.mode === "key" || c.mode === "account")) await saveConnection({ ...c, meta: { ...c.meta, ok: true, error: null } });
    return { ok: true, text, model: p.model };
  } catch (e) {
    // A swamped model doesn't make the key bad, so only a real refusal marks it as failing.
    if (c && (c.mode === "key" || c.mode === "account") && p.kind === "direct" && !p.well && !transient(e)) await saveConnection({ ...c, meta: { ...c.meta, ok: false, error: explain(e) } });
    return { ok: false, error: explain(e), model: p.model };
  }
}

export async function backbar(b: Record<string, unknown>, origin: URL) {
  const provider = String(b.provider ?? "") as ProviderId;
  const needs = () => {
    if (!PROVIDERS[provider]) throw new Oops(400, "No such AI.");
  };
  const conn = async (): Promise<Connection> =>
    (await loadCtx()).conns[provider] ?? { provider, mode: "auto", secret: null, hint: null, model: null, models: null, meta: {}, updated_at: "" };
  switch (b.action) {
    case "key":
      needs();
      return stock(provider, String(b.key ?? ""));
    case "mode": {
      needs();
      const mode = String(b.mode);
      const c = await conn();
      const can = ["byob", "well", "off", "auto"].includes(mode) || (mode === "key" && !!c.secret) || (mode === "account" && !!c.meta?.account);
      if (!can) throw new Oops(400, "Can't pour it that way.");
      return saveConnection({ ...c, mode }).then(() => ({ ok: true }));
    }
    case "model": {
      needs();
      const c = await conn();
      if (!c.models?.includes(String(b.model))) throw new Oops(400, "That model isn't on this key.");
      return saveConnection({ ...c, model: String(b.model), meta: { account: c.meta?.account, email: c.meta?.email } }).then(() => ({ ok: true }));
    }
    case "forget":
      needs();
      if (provider === "chatgpt") await signOut();
      return dropConnection(provider).then(() => ({ ok: true }));
    // Sign in with ChatGPT: start it, finish it with the address the browser stopped on, or sign out.
    case "signin":
      return begin(origin, !!b.fresh);
    case "signin_finish":
      return finish(String(b.url ?? ""));
    // On a hosted hub the owner's browser makes the last request to OpenAI itself and reports back.
    case "signin_prepare":
      return prepare(String(b.url ?? ""));
    case "signin_complete":
      return complete(b.token);
    case "signin_refused":
      return refused(Number(b.status) || 0, String(b.body ?? "").slice(0, 2000));
    case "signout": {
      const out = await signOut();
      await dropConnection("chatgpt");
      return out;
    }
    case "test":
      needs();
      return testPour(provider);
    case "gateway":
      if (b.on) {
        try {
          await generateText({ model: WELL_GATEWAY, prompt: "Say: ready", maxOutputTokens: 200 });
        } catch (e) {
          throw new Oops(402, explain(e));
        }
      }
      return setSetting("gateway", !!b.on).then(() => ({ ok: true }));
    case "well":
      return setSetting("well", PROVIDERS[provider] ? provider : null).then(() => ({ ok: true }));
    case "onboarded":
      return setSetting("onboarded", true).then(() => ({ ok: true }));
    case "muse":
      return { url: "/api/lastcall", token: process.env.HUB_API_TOKEN ?? null };
    // What the owner pastes into an AI's own app to add the hub as a custom connector.
    case "connector":
    case "connector_reset": {
      if (!APPS.includes(provider)) throw new Oops(400, "That app can't add a connector of its own.");
      if (b.action === "connector_reset") await resetConnector(provider);
      return { url: `${origin.origin}/api/mcp`, token: await connectorToken(provider) };
    }
    // The Barback: the program on the owner's computer that carries BYOB orders to AI websites.
    case "barback":
    case "barback_reset":
      if (b.action === "barback_reset") await resetBarback();
      return { url: origin.origin, token: await barbackToken() };
    case "barback_toggle":
      if (!WEB.includes(provider)) throw new Oops(400, "The Barback can't carry for that AI.");
      return setSetting(`barback:${provider}`, !!b.on).then(() => ({ ok: true }));
    default:
      throw new Oops(400, "Unknown request.");
  }
}
