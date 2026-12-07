// The Barback: a small program on the owner's own computer that carries BYOB orders to an AI's website,
// in a browser the owner is signed in to, and brings the answer back. No API key and no plan sign-in is
// held by the hub; the Barback holds only its own key, which lets it see BYOB orders and pour them.
import { AGENTS, PROVIDERS, type ProviderId } from "./agents";
import { safeEqual } from "./auth";
import { openOrders, orderForApp, pourFromBarback } from "./bar";
import { getSettings, listConnections, lock, now, setSetting, unlock } from "./db";
import { Oops } from "./http";

// The AIs with a chat website the Barback knows how to drive. Claude is left off on purpose: the Claude
// app pours for Rye and Gin through its own connector, on Anthropic's terms.
export const WEB: ProviderId[] = ["chatgpt", "gemini", "grok", "muse"];
// A Barback that hasn't checked in for this long counts as gone home.
const ONLINE_MS = 90_000;
// How long one claimed order is held for the Barback before anyone else may take it.
const CLAIM_MS = 6 * 60_000;

export type Site = { ok: boolean; note?: string | null; at?: string };
export type BarbackState = { online: boolean; seen: string | null; on: Partial<Record<ProviderId, boolean>>; sites: Partial<Record<ProviderId, Site>> };

export async function barbackToken(settings?: Record<string, unknown>) {
  const secret = process.env.HUB_SECRET;
  if (!secret) return null;
  const rev = Number((settings ?? (await getSettings()))["barback_rev"] ?? 1);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `bb_${Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`barback:${rev}`))).toString("base64url")}`;
}
export const resetBarback = async () => setSetting("barback_rev", Number((await getSettings())["barback_rev"] ?? 1) + 1);

export async function isBarback(header: string | null) {
  const given = (header ?? "").replace(/^Bearer\s+/i, "").trim();
  const real = await barbackToken();
  return !!real && !!given && safeEqual(given, real);
}

export async function barbackState(settings?: Record<string, unknown>): Promise<BarbackState> {
  const s = settings ?? (await getSettings());
  const seen = (s.barback_seen as string) ?? null;
  return {
    online: !!seen && Date.now() - Date.parse(seen) < ONLINE_MS,
    seen,
    on: Object.fromEntries(WEB.map((p) => [p, s[`barback:${p}`] === true])),
    sites: (s.barback_sites as BarbackState["sites"]) ?? {},
  };
}

// The AIs the Barback should carry for right now: switched on for it, and set to BYOB in the Back Bar.
async function carrying() {
  const [s, conns] = await Promise.all([getSettings(), listConnections()]);
  return WEB.filter((p) => s[`barback:${p}`] === true && conns.find((c) => c.provider === p)?.mode === "byob");
}

const own = (p: string, agent: string) => {
  const a = AGENTS.find((x) => x.id === agent);
  if (!a || a.provider !== p) throw new Oops(403, "That agent isn't one the Barback carries for.");
  return a;
};

// What the Barback can do with its key: check in, see what's waiting, claim one order, pour it, or give it back.
export async function barback(b: Record<string, unknown>) {
  switch (b.action) {
    case "checkin": {
      const sites: BarbackState["sites"] = {};
      const raw = (b.sites ?? {}) as Record<string, { ok?: unknown; note?: unknown }>;
      for (const p of WEB) if (raw[p]) sites[p] = { ok: raw[p].ok === true, note: raw[p].note ? String(raw[p].note).slice(0, 300) : null, at: now() };
      await setSetting("barback_seen", now());
      if (Object.keys(sites).length) await setSetting("barback_sites", { ...((await getSettings()).barback_sites as object), ...sites });
      return { carrying: await carrying() };
    }
    case "orders": {
      const list = await carrying();
      const all = (await Promise.all(list.map((p) => openOrders(p)))).flat();
      // Only orders whose turn has come: nobody ahead in the round, and in a proof round, the coder has poured.
      return { orders: all.filter((o) => !o.still_to_answer_first.length && !("ready" in o && o.ready === false)).map((o) => ({ ...o, provider: AGENTS.find((a) => a.id === o.agent)!.provider })) };
    }
    case "claim": {
      const thread = String(b.thread ?? "");
      const agent = own(String(b.provider ?? ""), String(b.agent ?? ""));
      if (!(await carrying()).includes(agent.provider)) throw new Oops(409, `${PROVIDERS[agent.provider].name} isn't set to go through the Barback.`);
      if (!(await lock(`barback:${thread}:${agent.id}`, CLAIM_MS))) throw new Oops(409, `${agent.name}'s order is already being carried.`);
      try {
        return { order: await orderForApp(agent.provider, thread, agent.id) };
      } catch (e) {
        await unlock(`barback:${thread}:${agent.id}`).catch(() => {});
        throw e;
      }
    }
    case "pour": {
      const thread = String(b.thread ?? "");
      const agent = own(String(b.provider ?? ""), String(b.agent ?? ""));
      try {
        const m = await pourFromBarback(thread, agent.id, String(b.answer ?? ""), typeof b.model === "string" ? b.model : undefined);
        return { poured: m.id };
      } finally {
        await unlock(`barback:${thread}:${agent.id}`).catch(() => {});
      }
    }
    case "release": {
      const agent = own(String(b.provider ?? ""), String(b.agent ?? ""));
      await unlock(`barback:${String(b.thread ?? "")}:${agent.id}`).catch(() => {});
      return { ok: true };
    }
    default:
      throw new Oops(400, "Unknown request.");
  }
}
