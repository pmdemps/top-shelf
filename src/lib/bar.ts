// The Bar: one question, several agents, each taking a turn.
import { AGENTS, PROVIDERS, getAgent, type Agent } from "./agents";
import * as db from "./db";
import { Oops } from "./http";
import { explain, house, loadCtx, pour, resolve } from "./pour";
import { lastAsk, plan, type Meta, type Msg } from "./round";

const OWNER = process.env.HUB_OWNER ?? "the owner";
const TZ = process.env.HUB_TIMEZONE ?? "America/New_York";
const MODES = ["roundtable", "debate", "bartender"];

const today = () =>
  `${new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone: TZ }).format(new Date())} (${TZ})`;
const who = (m: Msg) => (m.author === "you" ? OWNER : m.author === "bartender" ? "The Bartender" : (getAgent(m.author)?.name ?? m.author));
const real = (m: Msg) => m.meta?.pour !== "error" && m.meta?.pour !== "skip";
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

// Checks that this agent still owes a reply, and works out what it is allowed to see.
async function seat(thread: string, agentId: string) {
  const agent = getAgent(agentId);
  if (!agent) throw new Oops(400, "No such agent.");
  const ms = await db.getMessages(thread, 80);
  if (!plan(ms).some((s) => "agent" in s && s.agent === agentId)) throw new Oops(409, `${agent.name} doesn't owe a reply here.`);
  const i = lastAsk(ms);
  // In bartender mode everyone answers blind: they see the question, not each other.
  return { agent, seen: ms[i].meta?.mode === "bartender" ? ms.slice(0, i + 1) : ms };
}

// What a BYOB agent is handed to answer: its brief, the conversation it may see, and whose turn it is.
const orderFor = async (agent: Agent, seen: Msg[]) =>
  `${rules(agent, await cellar())}\n\nThe conversation so far:\n\n${transcript(seen)}\n\nReply now as ${agent.name}. Give only your reply.`;

async function say(b: Record<string, unknown>) {
  const message = String(b.message ?? "").trim();
  if (!message) throw new Oops(400, "Say something first.");
  const agents = (Array.isArray(b.agents) ? b.agents : []).filter((a) => getAgent(a));
  if (!agents.length) throw new Oops(400, "Pick at least one bottle.");
  const mode = MODES.includes(String(b.mode)) ? String(b.mode) : "roundtable";
  const at = db.now();
  const t =
    (b.thread ? await db.getThread(String(b.thread)) : null) ??
    (await db.saveThread({ id: db.uid(), title: titleOf(message), preview: null, agents: [], pinned: false, created_at: at, updated_at: at }));
  const m = await db.addMessage(t.id, "you", message, { agents, mode });
  return { thread: await db.saveThread({ ...t, preview: message.slice(0, 140), updated_at: m.created_at }), message: m };
}

async function turn(thread: string, agentId: string) {
  const { agent, seen } = await seat(thread, agentId);
  const ctx = await loadCtx();
  const p = resolve(agent, ctx);
  const prompt = `${transcript(seen)}\n\nReply now as ${agent.name}.`;
  if (p.kind === "byob") {
    const { app, name, ask } = PROVIDERS[agent.provider];
    const order = await orderFor(agent, seen);
    // Where the app takes a prompt in its address, the order rides along so it opens already typed in.
    // Long orders don't fit in an address, so those are carried by copy and paste as before.
    const filled = ask ? `${ask}${encodeURIComponent(order)}` : "";
    return { byob: { agent: agent.id, app, appName: name, order, ask: filled && filled.length <= 6000 ? filled : null } };
  }
  if (p.kind === "off" || p.kind === "locked") return { message: await reply(thread, agent.id, "Sat this one out. Not stocked.", { pour: "skip" }) };
  try {
    const text = await pour(p, ctx, rules(agent, await cellar()), prompt);
    return { message: await reply(thread, agent.id, text, { pour: p.well ? "well" : p.kind === "gateway" ? "house" : p.plan ? "plan" : "top", model: p.model }) };
  } catch (e) {
    return { message: await reply(thread, agent.id, explain(e), { pour: "error", model: p.model }) };
  }
}

async function judge(thread: string) {
  const ms = await db.getMessages(thread, 80);
  if (!plan(ms).some((s) => "judge" in s)) throw new Oops(409, "No verdict is owed here.");
  const i = lastAsk(ms);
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
      const { agent } = await seat(thread, agentId);
      const text = String(b.content ?? "").trim();
      if (!text) throw new Oops(400, "Paste the answer first.");
      return { message: await reply(thread, agent.id, text, { pour: "byob" }) };
    }
    case "skip": {
      const { agent } = await seat(thread, agentId);
      return { message: await reply(thread, agent.id, "Sat this one out.", { pour: "skip" }) };
    }
    case "retry": {
      const ms = await db.getMessages(thread, 80);
      const m = ms.find((x) => x.id === b.id);
      if (!m || ms.indexOf(m) < lastAsk(ms) || real(m)) throw new Oops(400, "Only a failed pour from the current round can be retried.");
      await db.dropMessage(m.id);
      return { ok: true };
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
      return mine(provider).flatMap((a) => {
        const at = steps.findIndex((s) => "agent" in s && s.agent === a.id);
        if (at < 0) return [];
        const ahead = steps.slice(0, at).flatMap((s) => ("agent" in s ? [getAgent(s.agent)?.name ?? s.agent] : []));
        return [{ thread: t.id, title: t.title, agent: a.id, name: a.name, asked: ask.content.slice(0, 300), asked_at: ask.created_at, mode: ask.meta?.mode ?? "roundtable", still_to_answer_first: ahead }];
      });
    }),
  );
  return all.flat();
}

export async function orderForApp(provider: string, thread: string, agentId: string) {
  own(provider, agentId);
  const { agent, seen } = await seat(thread, agentId);
  return orderFor(agent, seen);
}

export async function pourFromApp(provider: string, thread: string, agentId: string, answer: string, model?: string) {
  own(provider, agentId);
  const { agent } = await seat(thread, agentId);
  const text = answer.trim();
  if (!text) throw new Oops(400, "The answer is empty.");
  if (text.length > 30_000) throw new Oops(400, "That answer is too long for the bar. Keep it under 30,000 characters.");
  return reply(thread, agent.id, text, { pour: "app", app: PROVIDERS[agent.provider].name, model: model?.trim().slice(0, 60) || undefined });
}

export async function recentForApp() {
  return (await db.listThreads()).slice(0, 15).map((t) => ({ thread: t.id, title: t.title, updated_at: t.updated_at, preview: t.preview }));
}

export async function threadForApp(id: string) {
  const t = await db.getThread(id);
  if (!t) throw new Oops(404, "No such thread.");
  const ms = await db.getMessages(id, 80);
  const owed = plan(ms).map((s) => ("agent" in s ? (getAgent(s.agent)?.name ?? s.agent) : "The Bartender"));
  return `${t.title}\n\n${transcript(ms)}${owed.length ? `\n\nStill to answer: ${owed.join(", ")}.` : ""}`;
}

// Last Call: the daily recap. Muse pulls this; the app shows it too.
export async function lastCall() {
  const since = new Date(Date.now() - 864e5).toISOString();
  const [msgs, tasks, ctx] = await Promise.all([db.messagesSince(since), db.listTasks(), loadCtx()]);
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done" && t.updated_at >= since);
  const tab = AGENTS.map((a) => {
    const mine = open.filter((t) => t.agent_id === a.id);
    return `${a.name} (${a.role}): ${mine.length ? mine.map((t) => `${t.title} [${t.status}]`).join("; ") : "idle"}`;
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
