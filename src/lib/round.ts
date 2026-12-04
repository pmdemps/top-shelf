// The rules of a round, shared by the browser and the server.
export type Sev = "high" | "medium" | "low";
export type Finding = { sev: Sev; title: string; detail?: string; mark?: "real" | "noise" | null };
export type Verdict = "pass" | "fail" | "none";
export type Result = "pass" | "fail" | "split" | "short";
// One reviewer's line on a tally.
export type Weighed = { id?: string; agent: string; verdict: Verdict; why?: string; via?: string; same?: boolean; ticked?: number; findings: Finding[] };

// How a proof round is set up. It rides on the question.
export type Proof = { coder: string; reviewers: string[]; acceptance?: string[]; rules?: string; job?: string; cap?: number };
// What a reply was in a proof round. It rides on the reply.
export type Stamp = {
  role: "code" | "review" | "tally" | "ruling";
  round: number;
  stop?: boolean; // code: the coder stopped to ask instead of guessing
  verdict?: Verdict; // review
  why?: string; // review: why the stated verdict didn't count
  result?: Result; // tally
  cap?: number; // tally
  reviews?: Weighed[]; // tally
  ruling?: "accepted" | "dropped"; // ruling
};

export type Meta = { agents?: string[]; mode?: string; pour?: string; model?: string; app?: string; via?: string; proof?: Proof; step?: Stamp };
export type Msg = { id: string; thread?: string; author: string; content: string; meta: Meta | null; created_at: string };
export type Step = { agent: string } | { judge: true };

export const lastAsk = (ms: Msg[]) => ms.findLastIndex((m) => m.author === "you");
// A reply that says something: not a failed pour, and not an agent sitting out.
export const real = (m: Msg) => m.meta?.pour !== "error" && m.meta?.pour !== "skip";
export const isTally = (m: Msg) => m.meta?.step?.role === "tally";
// The round in play: everything said since the last count. Each round stands on its own, so a stray extra
// reply in one round can never be mistaken for a reply in the next.
export const sinceCount = (after: Msg[]) => after.slice(after.findLastIndex(isTally) + 1);

// A proof round can't go back and forth forever: two rounds unless the question says otherwise, four at most.
export const ROUNDS = 2;
export const capOf = (p: Proof) => Math.min(4, Math.max(1, Math.floor(Number(p.cap) || ROUNDS)));

// Proof: the coder writes, the reviewers check it blind, the count decides. A failed count sends it back
// to the coder until the rounds run out; then it stops and waits for the owner.
function proofPlan(proof: Proof, after: Msg[]): Step[] {
  if (after.some((m) => m.meta?.step?.role === "ruling")) return []; // the owner closed it
  const tallies = after.filter(isTally);
  const last = tallies[tallies.length - 1]?.meta?.step?.result;
  if (last === "pass" || last === "short" || tallies.length >= capOf(proof)) return [];
  const now = sinceCount(after);
  const by = (id: string) => now.filter((m) => m.author === id);
  const owed = proof.reviewers.filter((r) => !by(r).length).map((agent) => ({ agent }));
  const mine = by(proof.coder).pop();
  if (!mine) return [{ agent: proof.coder }, ...owed, { judge: true }];
  // A failed pour waits for "Try again". A coder who sat out, or stopped to ask, leaves nothing to review.
  if (!real(mine) || mine.meta?.step?.stop) return [];
  return [...owed, { judge: true }];
}

// What is still owed after the latest question: one reply per agent (two in a debate),
// then the Bartender's verdict in bartender mode. A proof round has its own order.
export function plan(ms: Msg[]): Step[] {
  const i = lastAsk(ms);
  if (i < 0) return [];
  const { agents = [], mode, proof } = ms[i].meta ?? {};
  const after = ms.slice(i + 1);
  if (mode === "proof" && proof) return proofPlan(proof, after);
  const count = (id: string) => after.filter((m) => m.author === id).length;
  const steps: Step[] = [];
  for (let pass = 0; pass < (mode === "debate" ? 2 : 1); pass++)
    for (const a of agents) if (count(a) <= pass) steps.push({ agent: a });
  if (mode === "bartender" && agents.length && !after.some((m) => m.author === "bartender")) steps.push({ judge: true });
  return steps;
}

// The steps that can go right now. When everyone answers blind they all pour at once; in a proof round the
// coder goes alone and then the reviewers go together; otherwise it is one at a time.
export function next(ms: Msg[]): Step[] {
  const steps = plan(ms);
  const first = steps[0];
  if (!first || "judge" in first) return steps.slice(0, 1);
  const { mode, proof } = ms[lastAsk(ms)].meta ?? {};
  const agents = steps.filter((s): s is { agent: string } => "agent" in s);
  if (mode === "bartender") return agents;
  if (mode === "proof" && proof) return first.agent === proof.coder ? [first] : agents;
  return [first];
}
