// A health check for the live site: GET /api/selftest?token=<HUB_API_TOKEN> (or the bearer header).
// Writes and removes one throwaway conversation; returns no secrets.
import { validApiToken } from "@/lib/auth";
import * as db from "@/lib/db";
import { barState } from "@/lib/pour";
import { plan } from "@/lib/round";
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
