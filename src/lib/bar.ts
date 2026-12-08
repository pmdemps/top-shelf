// The Bar: one question, several agents, each taking a turn.
import { AGENTS, PROVIDERS, getAgent, type Agent, type ProviderId } from "./agents";
import * as db from "./db";
import { Oops } from "./http";
import { moot, needsLines, raise, release, settle, waitingJobs } from "./needs";
import { explain, house, loadCtx, pour, resolve, type Pour } from "./pour";
import { ACCEPT, AGAIN, DROP, coderBrief, judge as count, readStop, reviewerBrief, shortLine, tallyText, weigh } from "./proof";
import { capOf, isTally, lastAsk, next, plan, real, sinceCount, type Meta, type Msg, type Proof } from "./round";

const OWNER = process.env.HUB_OWNER ?? "the owner";
const TZ = process.env.HUB_TIMEZONE ?? "America/New_York";
const MODES = ["roundtable", "debate", "bartender", "proof"];
const POURS = ["direct", "gateway", "byob"];

const today = () =>
  `${new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone: TZ }).format(new Date())} (${TZ})`;
const who = (m: Msg) => (m.author === "you" ? OWNER : m.author === "bartender" ? "The Bartender" : (getAgent(m.author)?.name ?? m.author));
const nameOf = (id: string) => getAgent(id)?.name ?? id;
const transcript = (ms: Msg[]) =>
  ms
    .filter(real)
    .slice(-40)
    .map((m) => `[${who(m)}]: ${m.content}`)
    .join("\n\n");
const titleOf = (s: string) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length <= 60 ? one : `${one.slice(0, 60).replace(/\s+\S*$/, "")}…`;
};

async function cellar() {
  const notes = await db.listNotes();
  if (!notes.length) return "";
  return `\n\nShared notes ${OWNER} saved for every agent:\n${notes
    .slice(0, 30)
    .map((n) => `## ${n.title}\n${n.body}`)
    .join("\n\n")}`;
}

const rules = (a: Agent, notes: string) =>
  `You are ${a.name}, one of several AI agents in "Top Shelf", a private hub where different AIs work together for one person, ${OWNER}.
${a.brief}
Other agents may have replied already; their names appear in square brackets. Build on them, disagree when you have a real reason, and don't repeat what they said.
Be direct and concise. Say so when you're unsure.
If a choice belongs to ${OWNER} (spending money, deleting or sending something, picking between real alternatives, anything the request doesn't settle), don't guess: say what needs deciding and which option you'd pick.
Right now it is ${today()}.${notes}`;

async function reply(thread: string, author: string, content: string, meta: Meta) {
  const m = await db.addMessage(thread, author, content, meta);
  const t = await db.getThread(thread);
  if (t)
    await db.saveThread({
      ...t,
      preview: content.slice(0, 140),
      agents: [...new Set([...t.agents, author])].filter((a) => a !== "bartender"),
      updated_at: m.created_at,
    });
  return m;
}

// Which AI really answers for an agent: its own, or whichever one stands in for it.
const GATE: Record<string, ProviderId> = { anthropic: "claude", openai: "chatgpt", google: "gemini", xai: "grok", spacexai: "grok", meta: "muse" };
const viaOf = (a: Agent, p: Pour): ProviderId =>
  p.kind === "direct" && p.provider ? p.provider : p.kind === "gateway" ? (GATE[(p.model ?? "").split("/")[0]] ?? a.provider) : a.provider;

type Seat = { pf: Proof; role: "code" | "review"; round: number };

// Checks that this agent still owes a reply, and works out what it is allowed to see.
async function seat(thread: string, agentId: string) {
  const agent = getAgent(agentId);
  if (!agent) throw new Oops(400, "No such agent.");
  const ms = await db.getMessages(thread, 80);
  if (!plan(ms).some((s) => "agent" in s && s.agent === agentId)) throw new Oops(409, `${agent.name} doesn't owe a reply here.`);
  const i = lastAsk(ms);
  const { mode, proof: pf } = ms[i].meta ?? {};
  if (mode === "proof" && pf) {
    // A proof round has an order: the coder first, then the reviewers.
    if (!next(ms).some((s) => "agent" in s && s.agent === agentId)) throw new Oops(409, `${agent.name} can't pour yet. ${nameOf(pf.coder)} goes first.`);
    const after = ms.slice(i + 1);
    const role = agentId === pf.coder ? ("code" as const) : ("review" as const);
    // The coder sees everything. A reviewer sees the question, the work and the counts so far, never another review.
    const seen = role === "code" ? ms : [...ms.slice(0, i + 1), ...after.filter((m) => real(m) && (m.author === pf.coder || isTally(m)))];
    return { agent, seen, proof: { pf, role, round: after.filter(isTally).length + 1 } as Seat };
  }
  // In bartender mode everyone answers blind: they see the question, not each other.
  return { agent, seen: mode === "bartender" ? ms.slice(0, i + 1) : ms, proof: null };
}

// What a proof round asks of this agent, on top of its usual brief.
async function proofBrief(agent: Agent, { pf, role, round }: Seat) {
  const note = pf.rules ? (await db.listNotes()).find((n) => n.id === pf.rules) : null;
  const o = { owner: OWNER, round, cap: capOf(pf), acceptance: pf.acceptance ?? [], rules: note ? note.body : null };
  return role === "code" ? coderBrief(o) : reviewerBrief({ ...o, coder: nameOf(pf.coder) });
}

// What a BYOB agent is handed to answer: its brief, the conversation it may see, and whose turn it is.
const orderFor = async (agent: Agent, seen: Msg[], proof: Seat | null) =>
  `${rules(agent, await cellar())}${proof ? `\n\n${await proofBrief(agent, proof)}` : ""}\n\nThe conversation so far:\n\n${transcript(seen)}\n\nReply now as ${agent.name}. Give only your reply.`;

// Lands a reply. In a proof round it is stamped with what it was: the work, a stop, or a review and its verdict.
async function land(thread: string, agent: Agent, text: string, meta: Meta, proof: Seat | null) {
  if (!proof) return reply(thread, agent.id, text, meta);
  const { pf, role, round } = proof;
  if (role === "review") {
    const w = weigh(text, pf.acceptance?.length ?? 0);
    return reply(thread, agent.id, text, { ...meta, step: { role, round, verdict: w.verdict, ...(w.why ? { why: w.why } : {}) } });
  }
  const asked = readStop(text);
  const m = await reply(thread, agent.id, text, { ...meta, step: { role, round, ...(asked ? { stop: true } : {}) } });
  if (asked) await raise({ kind: "proof", thread, task: pf.job ?? null, agent: agent.id, title: (await db.getThread(thread))?.title ?? "A proof round", ...asked, detail: { type: "question", round } });
  return m;
}

const lines = (v: unknown, max: number) =>
  (Array.isArray(v) ? v.map(String) : String(v ?? "").split("\n"))
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, max);

// Proof needs one agent to write and at least two to check, one of them on a different AI than the writer.
async function proofSetup(b: Record<string, unknown>, agents: string[]): Promise<Proof> {
  const ctx = await loadCtx();
  const pours = Object.fromEntries(agents.map((a) => [a, resolve(getAgent(a)!, ctx)]));
  const can = agents.filter((a) => POURS.includes(pours[a].kind));
  const coder = can.includes(String(b.coder)) ? String(b.coder) : can.includes("rye") ? "rye" : can[0];
  const reviewers = can.filter((a) => a !== coder);
  if (!coder || reviewers.length < 2) throw new Oops(400, "Proof needs a coder and at least two reviewers. Pick three bottles or more.");
  const via = (a: string) => viaOf(getAgent(a)!, pours[a]);
  if (!reviewers.some((r) => via(r) !== via(coder)))
    throw new Oops(400, `Proof needs at least one reviewer on a different AI than ${nameOf(coder)}. Right now every bottle you picked pours from ${PROVIDERS[via(coder)].name}.`);
  const rules = typeof b.rules === "string" && b.rules && (await db.listNotes()).some((n) => n.id === b.rules) ? b.rules : undefined;
  const job = typeof b.job === "string" && b.job && (await db.listTasks()).some((t) => t.id === b.job) ? b.job : undefined;
  const cap = Number(process.env.PROOF_ROUNDS) || undefined;
  return { coder, reviewers, acceptance: lines(b.acceptance, 12), ...(rules ? { rules } : {}), ...(job ? { job } : {}), ...(cap ? { cap } : {}) };
}

async function say(b: Record<string, unknown>) {
  const message = String(b.message ?? "").trim();
  if (!message) throw new Oops(400, "Say something first.");
  const agents = [...new Set<string>(Array.isArray(b.agents) ? b.agents.map(String) : [])].filter((a) => getAgent(a));
  if (!agents.length) throw new Oops(400, "Pick at least one bottle.");
  const mode = MODES.includes(String(b.mode)) ? String(b.mode) : "roundtable";
  const proof = mode === "proof" ? await proofSetup(b, agents) : null;
  const at = db.now();
  const had = b.thread ? await db.getThread(String(b.thread)) : null;
  // Asking again in a conversation answers whatever it was stopped on.
  if (had) await moot({ thread: had.id }, "answered in the conversation");
  const t = had ?? (await db.saveThread({ id: db.uid(), title: titleOf(message), preview: null, agents: [], pinned: false, created_at: at, updated_at: at }));
  const m = await db.addMessage(t.id, "you", message, proof ? { agents: [proof.coder, ...proof.reviewers], mode, proof } : { agents, mode });
  return { thread: await db.saveThread({ ...t, preview: message.slice(0, 140), updated_at: m.created_at }), message: m };
}

async function turn(thread: string, agentId: string) {
  const { agent, seen, proof } = await seat(thread, agentId);
  const ctx = await loadCtx();
  const p = resolve(agent, ctx);
  const prompt = `${transcript(seen)}\n\nReply now as ${agent.name}.`;
  if (p.kind === "byob") {
    const { app, name, ask } = PROVIDERS[agent.provider];
    const order = await orderFor(agent, seen, proof);
    // Where the app takes a prompt in its address, the order rides along so it opens already typed in.
    // Long orders don't fit in an address, so those are carried by copy and paste as before.
    const filled = ask ? `${ask}${encodeURIComponent(order)}` : "";
    return { byob: { agent: agent.id, app, appName: name, order, ask: filled && filled.length <= 6000 ? filled : null } };
  }
  if (p.kind === "off" || p.kind === "locked") return { message: await reply(thread, agent.id, "Sat this one out. Not stocked.", { pour: "skip" }) };
  // In a proof round an agent pours once per round. Two screens open on the same conversation would otherwise
  // both ask for it and pay for it twice.
  const held = proof ? `pour:${thread}:${agent.id}` : null;
  if (held) {
    if (!(await db.lock(held, 200_000))) throw new Oops(409, `${agent.name} is already pouring this one.`);
    // Checked again now that the lock is held: the other screen may have finished this pour a moment ago.
    try {
      await seat(thread, agentId);
    } catch (e) {
      await db.unlock(held).catch(() => {});
      throw e;
    }
  }
  try {
    const system = `${rules(agent, await cellar())}${proof ? `\n\n${await proofBrief(agent, proof)}` : ""}`;
    const text = await pour(p, ctx, system, prompt);
    const meta: Meta = { pour: p.well ? "well" : p.kind === "gateway" ? "house" : p.plan ? "plan" : "top", model: p.model, ...(proof ? { via: viaOf(agent, p) } : {}) };
    return { message: await land(thread, agent, text, meta, proof) };
  } catch (e) {
    return { message: await reply(thread, agent.id, explain(e), { pour: "error", model: p.model }) };
  } finally {
    if (held) await db.unlock(held).catch(() => {});
  }
}

// The count at the end of a proof round. Nothing is asked of an AI here: the reviews are read and added up.
async function tally(thread: string) {
  // One count per round, even if two screens ask for it at the same moment.
  if (!(await db.lock(`count:${thread}`, 20_000))) throw new Oops(409, "The count is already under way.");
  try {
    return await countRound(thread, await db.getMessages(thread, 80));
  } finally {
    await db.unlock(`count:${thread}`);
  }
}
async function countRound(thread: string, ms: Msg[]) {
  const i = lastAsk(ms);
  const pf = ms[i]?.meta?.proof;
  const first = next(ms)[0];
  if (!pf || !first || !("judge" in first)) throw new Oops(409, "The reviewers aren't all in yet.");
  const after = ms.slice(i + 1);
  const round = after.filter(isTally).length + 1;
  const cap = capOf(pf);
  // Each agent's latest reply in this round.
  const at = (id: string) => sinceCount(after).filter((m) => m.author === id).pop();
  const turned = pf.reviewers.map((id) => ({ agent: id, m: at(id) })).map(({ agent, m }) => ({ agent, m, text: m && real(m) ? m.content : null, via: m?.meta?.via }));
  const out = count(turned, at(pf.coder)?.meta?.via, pf.acceptance?.length ?? 0);
  // Every review that was really written goes in the log, so the scorecard can tell who catches what.
  const rows = [];
  for (const [n, r] of out.reviews.entries()) {
    const m = turned[n].m;
    if (turned[n].text === null || !m) {
      rows.push(r);
      continue;
    }
    const id = db.uid();
    await db.saveReview({ id, thread, message: m.id, round, agent: r.agent, via: r.via ?? null, model: m.meta?.model ?? null, verdict: r.verdict, findings: r.findings, created_at: db.now() });
    rows.push({ ...r, id });
  }
  const text = tallyText(out.result, round, cap, rows, nameOf, pf.coder, OWNER);
  const message = await reply(thread, "bartender", text, { pour: "tally", step: { role: "tally", round, cap, result: out.result, reviews: rows } });
  const title = (await db.getThread(thread))?.title ?? "A proof round";
  if (out.result === "pass") await jot(pf.job, `Proved in round ${round}: ${shortLine(rows, nameOf)}.`);
  else if (out.result === "short" || round >= cap) {
    const worst = rows.flatMap((r) => r.findings.map((f) => ({ ...f, by: r.agent }))).sort((a, b) => "hml".indexOf(a.sev[0]) - "hml".indexOf(b.sev[0]))[0];
    await raise({
      kind: "proof",
      thread,
      task: pf.job ?? null,
      agent: pf.coder,
      title,
      happened:
        out.result === "short"
          ? `Round ${round}: not enough reviewers gave a verdict that counts. ${shortLine(rows, nameOf)}.`
          : `It didn't pass proof after ${round} ${round > 1 ? "rounds" : "round"}${out.result === "split" ? ", and the reviewers disagree" : ""}. ${shortLine(rows, nameOf)}.`,
      need: "Decide what happens to this work.",
      options: [AGAIN, ACCEPT, DROP],
      recommend: AGAIN,
      why: out.result === "short" ? "It hasn't been checked by two reviewers yet." : worst ? `${nameOf(worst.by)} still has a ${worst.sev.toUpperCase()} finding open: ${worst.title}.` : "A reviewer failed it.",
      detail: { type: "failed", round, result: out.result, reviews: rows },
    });
  }
  return { message };
}
// Adds a dated line to a job's note.
async function jot(job: string | undefined, line: string) {
  const t = job ? await db.getTask(job) : null;
  if (t) await db.saveTask({ ...t, note: `${t.note ? `${t.note}\n\n` : ""}${line}` });
}

async function judge(thread: string) {
  const ms = await db.getMessages(thread, 80);
  if (!plan(ms).some((s) => "judge" in s)) throw new Oops(409, "No verdict is owed here.");
  const i = lastAsk(ms);
  if (ms[i].meta?.mode === "proof" && ms[i].meta?.proof) return tally(thread);
  const answers = ms.slice(i + 1).filter((m) => real(m) && m.author !== "bartender");
  if (!answers.length) return { message: await reply(thread, "bartender", "Nobody poured, so there's nothing to judge.", { pour: "skip" }) };
  const ctx = await loadCtx();
  const h = house(ctx);
  if (!h) return { message: await reply(thread, "bartender", "The Bartender needs one AI that pours on its own to judge a round: a key, a ChatGPT sign-in, or the house account.", { pour: "error" }) };
  try {
    const text = await pour(
      h,
      ctx,
      `You are The Bartender in "Top Shelf", ${OWNER}'s private AI hub. Several AI agents answered the same question without seeing each other. Judge them, then serve one final answer: the best one, improved with anything good from the rest. Open with a one-line verdict such as "Best pour: Rye. Tequila had the better point on pricing." Right now it is ${today()}.`,
      `${OWNER} asked:\n${ms[i].content}\n\n${transcript(answers)}`,
    );
    return { message: await reply(thread, "bartender", text, { pour: h.kind === "gateway" ? "house" : h.plan ? "plan" : "top", model: h.model }) };
  } catch (e) {
    return { message: await reply(thread, "bartender", explain(e), { pour: "error", model: h.model }) };
  }
}

// A proof round that was counted without a reviewer whose pour failed can be reopened by retrying that pour:
// the count comes off, and so does the stop it raised. Returns the id of the count that was taken back.
async function reopen(thread: string, ms: Msg[], failed: Msg) {
  const ask = ms[lastAsk(ms)];
  if (ask.meta?.mode !== "proof" || !ask.meta.proof) return null;
  const later = ms.slice(ms.indexOf(failed) + 1);
  const counted = later.filter(isTally);
  if (!counted.length) return null;
  if (counted.length > 1 || later[later.length - 1] !== counted[0]) throw new Oops(400, "That round is closed. Ask again to run a fresh proof.");
  for (const r of counted[0].meta?.step?.reviews ?? []) if (r.id) await db.dropReview(r.id);
  for (const s of await db.listStops(true)) {
    if (s.thread !== thread || s.detail?.type !== "failed") continue;
    await db.dropStop(s.id);
    await release(s.task); // the job it held up isn't waiting on anyone now
  }
  await db.dropMessage(counted[0].id);
  return counted[0].id;
}

// The owner answers a stop. For a job that is the whole of it: the answer is logged and the job goes back to
// work. For a proof round the answer also moves the conversation: another round, a ruling, or the coder's
// question answered and the round started over.
export async function resolveStop(id: string, answer: string) {
  const stop = await settle(id, answer);
  if (stop.kind !== "proof" || !stop.thread) return { ok: true };
  const thread = stop.thread;
  const ms = await db.getMessages(thread, 80);
  const i = lastAsk(ms);
  const ask = i >= 0 ? ms[i] : null;
  if (!ask || ask.meta?.mode !== "proof" || !ask.meta.proof || !(await db.getThread(thread))) return { ok: true };
  const pf = ask.meta.proof;
  const text = stop.answer ?? "";
  const failed = stop.detail?.type === "failed";
  const is = (option: string) => text.toLowerCase() === option.toLowerCase();
  if (failed && (is(ACCEPT) || is(DROP))) {
    const ruling = is(ACCEPT) ? ("accepted" as const) : ("dropped" as const);
    const line = ruling === "accepted" ? `${OWNER} accepted it as it stands, without a passed proof.` : `${OWNER} dropped this one.`;
    await reply(thread, "bartender", line, { pour: "tally", step: { role: "ruling", round: ms.slice(i + 1).filter(isTally).length, ruling } });
    await jot(pf.job, ruling === "accepted" ? "Accepted by the owner without a passed proof." : "Proof dropped by the owner.");
    return { ok: true, thread };
  }
  const content = failed ? (is(AGAIN) ? "Go another round. Fix what the reviewers flagged." : text) : `You asked: ${stop.need}\n\nMy answer: ${text}`;
  const m = await db.addMessage(thread, "you", content, { agents: [pf.coder, ...pf.reviewers], mode: "proof", proof: pf });
  const t = await db.getThread(thread);
  if (t) await db.saveThread({ ...t, preview: content.slice(0, 140), updated_at: m.created_at });
  // The round is owed again, and the bar that opens this conversation pours it.
  return { ok: true, thread, run: true };
}

export async function act(b: Record<string, unknown>) {
  const thread = String(b.thread ?? "");
  const agentId = String(b.agent ?? "");
  switch (b.action) {
    case "say":
      return say(b);
    case "turn":
      return turn(thread, agentId);
    case "judge":
      return judge(thread);
    case "manual": {
      const { agent, proof } = await seat(thread, agentId);
      const text = String(b.content ?? "").trim();
      if (!text) throw new Oops(400, "Paste the answer first.");
      return { message: await land(thread, agent, text, { pour: "byob", ...(proof ? { via: agent.provider } : {}) }, proof) };
    }
    case "skip": {
      const { agent } = await seat(thread, agentId);
      return { message: await reply(thread, agent.id, "Sat this one out.", { pour: "skip" }) };
    }
    case "retry": {
      const ms = await db.getMessages(thread, 80);
      const m = ms.find((x) => x.id === b.id);
      if (!m || ms.indexOf(m) < lastAsk(ms) || real(m)) throw new Oops(400, "Only a failed pour from the current round can be retried.");
      const undone = await reopen(thread, ms, m);
      await db.dropMessage(m.id);
      return { ok: true, undone };
    }
    default:
      throw new Oops(400, "Unknown request.");
  }
}

// --- App connectors -------------------------------------------------------------
// An AI's own app (Claude, Muse, Grok) reaches into the hub and pours for that AI's own agents, signed in
// as the owner on the owner's own account. The hub never holds a sign-in for it; it only hands the app its
// orders and takes its replies. Each app's key lets it pour for its own agents and nobody else's.
const mine = (provider: string) => AGENTS.filter((a) => a.provider === provider);
const namesOf = (provider: string) => mine(provider).map((a) => a.name).join(" and ");
function own(provider: string, agentId: string) {
  if (!mine(provider).some((a) => a.id === agentId)) throw new Oops(403, `This connector pours for ${namesOf(provider)} only.`);
}

// Rounds from the last three days where one of this AI's agents still owes a reply.
export async function openOrders(provider: string) {
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const threads = (await db.listThreads()).filter((t) => t.updated_at >= since).slice(0, 12);
  const all = await Promise.all(
    threads.map(async (t) => {
      const ms = await db.getMessages(t.id, 80);
      const steps = plan(ms);
      const ask = ms[lastAsk(ms)];
      const pf = ask?.meta?.mode === "proof" ? ask.meta.proof : undefined;
      const now = next(ms);
      return mine(provider).flatMap((a) => {
        const at = steps.findIndex((s) => "agent" in s && s.agent === a.id);
        if (at < 0) return [];
        const ready = !pf || now.some((s) => "agent" in s && s.agent === a.id);
        // In a proof round the reviewers don't wait on each other, only on the coder.
        const ahead = pf ? (ready ? [] : [nameOf(pf.coder)]) : steps.slice(0, at).flatMap((s) => ("agent" in s ? [nameOf(s.agent)] : []));
        return [
          {
            thread: t.id,
            title: t.title,
            agent: a.id,
            name: a.name,
            asked: ask.content.slice(0, 300),
            asked_at: ask.created_at,
            mode: ask.meta?.mode ?? "roundtable",
            ...(pf ? { role: a.id === pf.coder ? "coder" : "blind reviewer", ready } : {}),
            still_to_answer_first: ahead,
          },
        ];
      });
    }),
  );
  return all.flat();
}

export async function orderForApp(provider: string, thread: string, agentId: string) {
  own(provider, agentId);
  const { agent, seen, proof } = await seat(thread, agentId);
  return orderFor(agent, seen, proof);
}

export async function pourFromApp(provider: string, thread: string, agentId: string, answer: string, model?: string) {
  own(provider, agentId);
  const { agent, proof } = await seat(thread, agentId);
  const text = answer.trim();
  if (!text) throw new Oops(400, "The answer is empty.");
  if (text.length > 30_000) throw new Oops(400, "That answer is too long for the bar. Keep it under 30,000 characters.");
  return land(thread, agent, text, { pour: "app", app: PROVIDERS[agent.provider].name, model: model?.trim().slice(0, 60) || undefined, ...(proof ? { via: agent.provider } : {}) }, proof);
}

// The Barback carried the order to the AI's website and brought this back.
export async function pourFromBarback(thread: string, agentId: string, answer: string, model?: string) {
  const { agent, proof } = await seat(thread, agentId);
  const text = answer.trim();
  if (!text) throw new Oops(400, "The answer is empty.");
  if (text.length > 30_000) throw new Oops(400, "That answer is too long for the bar. Keep it under 30,000 characters.");
  return land(thread, agent, text, { pour: "barback", app: PROVIDERS[agent.provider].name, model: model?.trim().slice(0, 60) || undefined, ...(proof ? { via: agent.provider } : {}) }, proof);
}

export async function recentForApp() {
  return (await db.listThreads()).slice(0, 15).map((t) => ({ thread: t.id, title: t.title, updated_at: t.updated_at, preview: t.preview }));
}

export async function threadForApp(id: string) {
  const t = await db.getThread(id);
  if (!t) throw new Oops(404, "No such thread.");
  const ms = await db.getMessages(id, 80);
  const owed = plan(ms).map((s) => ("agent" in s ? nameOf(s.agent) : "The Bartender"));
  return `${t.title}\n\n${transcript(ms)}${owed.length ? `\n\nStill to answer: ${owed.join(", ")}.` : ""}`;
}

// Last Call: the daily recap. Muse pulls this; the app shows it too. Whatever is waiting on the owner goes first.
export async function lastCall() {
  const waiting = await needsLines().catch(() => []);
  const top = waiting.length ? `NEEDS YOU (${waiting.length}):\n${waiting.join("\n")}\n\n` : "";
  const brief = await recap();
  return { summary: `${top}${brief.summary}`, tab: brief.tab, needs_you: waiting };
}

async function recap() {
  const since = new Date(Date.now() - 864e5).toISOString();
  const [msgs, tasks, ctx, waiting] = await Promise.all([db.messagesSince(since), db.listTasks(), loadCtx(), waitingJobs().catch(() => new Set<string>())]);
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done" && t.updated_at >= since);
  const tab = AGENTS.map((a) => {
    const mine = open.filter((t) => t.agent_id === a.id);
    return `${a.name} (${a.role}): ${mine.length ? mine.map((t) => `${t.title} [${waiting.has(t.id) ? "needs you" : t.status}]`).join("; ") : "idle"}`;
  }).join("\n");
  const said = msgs.filter(real);
  if (!said.length && !done.length) return { summary: "Quiet day at the bar. Nothing new in the last 24 hours.", tab };

  const h = house(ctx);
  if (h)
    try {
      const summary = await pour(
        h,
        ctx,
        `You write "Last Call", a short end-of-day brief for ${OWNER} from the Top Shelf hub. Plain text, under 200 words: what got done, what each agent is still working on, and anything that needs ${OWNER}. Right now it is ${today()}.`,
        `Conversations in the last 24 hours:\n${said.map((m) => `[${who(m)}]: ${m.content.slice(0, 600)}`).join("\n")}\n\nFinished tasks: ${done.map((t) => t.title).join("; ") || "none"}\n\nThe Tab right now:\n${tab}`,
      );
      return { summary, tab };
    } catch {}
  // Nothing stocked that can write it up, so give the plain count.
  const asked = said.filter((m) => m.author === "you").length;
  return {
    summary: `In the last 24 hours: ${asked} asked, ${said.length - asked} poured, ${done.length} finished on The Tab. Stock an AI that pours on its own and this gets written up properly.`,
    tab,
  };
}
