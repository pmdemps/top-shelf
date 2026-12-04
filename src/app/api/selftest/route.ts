// A health check for the live site: GET /api/selftest?token=<HUB_API_TOKEN> (or the bearer header).
// Writes and removes one throwaway conversation; returns no secrets.
import { validApiToken } from "@/lib/auth";
import * as db from "@/lib/db";
import { needs } from "@/lib/needs";
import { barState } from "@/lib/pour";
import { judge, readStop, weigh } from "@/lib/proof";
import { next, plan, type Msg } from "@/lib/round";
import { probe } from "@/lib/siwc";
import { seal, unseal } from "@/lib/vault";

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!validApiToken(req.headers.get("authorization")) && !validApiToken(`Bearer ${token}`)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const checks: Record<string, string> = {};
  const run = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      checks[name] = "ok";
    } catch (e) {
      checks[name] = `FAIL: ${(e as Error).message}`;
    }
  };
  const id = `selftest-${db.uid()}`;
  const must = (ok: unknown, why: string) => {
    if (!ok) throw new Error(why);
  };
  await run("vault", async () => must((await unseal(await seal("neat"))) === "neat", "round trip"));
  await run("threads", async () => {
    const at = db.now();
    await db.saveThread({ id, title: "selftest", preview: null, agents: ["rye"], pinned: false, created_at: at, updated_at: at });
    must((await db.getThread(id))?.agents[0] === "rye", "not saved");
  });
  await run("messages", async () => {
    await db.addMessage(id, "you", "ping-pong", { agents: ["rye"], mode: "roundtable" });
    const ms = await db.getMessages(id);
    must(ms.length === 1 && ms[0].meta?.agents?.[0] === "rye", "meta lost");
    must(plan(ms).length === 1, "plan");
  });
  await run("search", async () => must((await db.listThreads("ping-pong")).some((t) => t.id === id), "not found"));
  await run("list", async () => must((await db.listThreads()).some((t) => t.id === id), "not listed"));
  await run("cleanup", async () => {
    await db.dropThread(id);
    must(!(await db.getThread(id)) && !(await db.getMessages(id)).length, "still there");
  });
  await run("settings", async () => {
    await db.setSetting("selftest", db.now());
    must((await db.getSettings()).selftest, "not saved");
  });
  await run("lock", async () => {
    await db.unlock("selftest");
    must(await db.lock("selftest"), "couldn't take it");
    must(!(await db.lock("selftest")), "taken twice");
    await db.unlock("selftest");
    must(await db.lock("selftest"), "not released");
    await db.unlock("selftest");
  });
  await run("tab", () => db.listTasks());
  await run("cellar", () => db.listNotes());
  // Your Round and Proof. These fail on a hub whose database hasn't had the newer part of schema.sql run.
  const task = db.uid();
  const fix = "run supabase/schema.sql again in the Supabase SQL editor";
  await run("tab fields", async () => {
    try {
      await db.saveTask({ id: task, agent_id: "rye", title: "selftest", status: "working", acceptance: ["one", "two"], blocked_by: [] });
      const t = await db.getTask(task);
      must(t?.status === "working" && t.acceptance.length === 2, "acceptance lost");
    } catch (e) {
      throw new Error(`${(e as Error).message}; ${fix}`);
    }
  });
  await run("stops", async () => {
    try {
      const stop = { id: db.uid(), kind: "job" as const, task, thread: null, agent: "rye", title: "selftest", happened: "", need: "pick", options: ["a", "b"], recommend: "a", why: null, detail: null, answer: null, took_recommended: null, asked_at: db.now(), answered_at: null };
      await db.saveStop(stop);
      must((await db.listStops(true)).some((s) => s.id === stop.id && s.options.length === 2), "not saved");
      must((await needs()).stops.some((s) => s.id === stop.id), "not in Your Round");
      await db.dropTask(task); // takes its open stop with it
      must(!(await db.getStop(stop.id)) && !(await db.getTask(task)), "still there");
    } catch (e) {
      await db.dropTask(task).catch(() => {});
      throw new Error(`${(e as Error).message}; ${fix}`);
    }
  });
  await run("reviews", async () => {
    try {
      const row = { id: db.uid(), thread: id, message: null, round: 1, agent: "scotch", via: "gemini", model: null, verdict: "fail" as const, findings: [{ sev: "high" as const, title: "selftest" }], created_at: db.now() };
      await db.saveReview(row);
      must((await db.getReview(row.id))?.findings[0]?.title === "selftest", "not saved");
      await db.dropReview(row.id);
      must(!(await db.getReview(row.id)), "still there");
    } catch (e) {
      throw new Error(`${(e as Error).message}; ${fix}`);
    }
  });
  await run("proof", async () => {
    const ask: Msg = { id: "1", author: "you", content: "q", created_at: "", meta: { agents: ["rye", "scotch", "tequila"], mode: "proof", proof: { coder: "rye", reviewers: ["scotch", "tequila"] } } };
    const code: Msg = { id: "2", author: "rye", content: "work", created_at: "", meta: { step: { role: "code", round: 1 } } };
    must(next([ask]).length === 1 && next([ask, code]).length === 2, "order of a round");
    must(weigh("Looks fine to me.", 0).verdict === "none" && weigh("VERDICT: PASS\nFINDINGS: none", 0).verdict === "pass", "reading a review");
    const pass = "VERDICT: PASS\nFINDINGS: none";
    must(judge([{ agent: "scotch", text: pass, via: "gemini" }, { agent: "tequila", text: pass, via: "chatgpt" }], "claude", 0).result === "pass", "the count");
    must(judge([{ agent: "scotch", text: pass, via: "gemini" }, { agent: "tequila", text: "VERDICT: FAIL\nFINDINGS:\n1. [HIGH] x - y", via: "chatgpt" }], "claude", 0).result === "split", "a split");
    must(readStop("NEEDS YOU\nWhat I need: pick\nOptions:\n1. a\n2. b\nRecommend: 2")?.recommend === "b", "reading a stop");
  });
  let state: unknown = null;
  await run("state", async () => {
    const s = await barState();
    state = { storage: s.storage, pours: Object.fromEntries(s.agents.map((a) => [a.id, a.pour.kind])), gateway: s.gateway, house: s.house, onboarded: s.onboarded };
  });
  const extra: Record<string, unknown> = {};
  // ?signin=1 adds the note from the last ChatGPT sign-in. ?probe=chatgpt also asks OpenAI's sign-in server how it answers this hub.
  const ask = new URL(req.url).searchParams;
  if (ask.get("signin") === "1" || ask.get("probe") === "chatgpt") {
    const settings = await db.getSettings();
    extra.signin = { last: settings.siwc_last ?? null, attempt_open: !!settings.siwc_pending, signed_in: !!settings.siwc_cred };
    if (ask.get("probe") === "chatgpt") extra.probe = await probe(`https://${req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost"}`);
  }
  return Response.json({ ok: Object.values(checks).every((v) => v === "ok"), checks, state, ...extra });
}
