// Proof: reading what the coder and the reviewers wrote, and counting the verdicts. No AI is asked to judge,
// so a count costs nothing and comes out the same every time.
import type { Finding, Result, Sev, Verdict, Weighed } from "./round";

const SEVS: Record<string, Sev> = {
  critical: "high", blocker: "high", severe: "high", high: "high", major: "high",
  medium: "medium", med: "medium", moderate: "medium",
  low: "low", minor: "low", nit: "low", nitpick: "low", info: "low", trivial: "low",
};
const SEV_WORD = Object.keys(SEVS).join("|");
const RANK: Record<Sev, number> = { high: 0, medium: 1, low: 2 };
// Markdown dressing that models put around a label: "**VERDICT:**", "## Findings", "> - [x]".
const bare = (line: string) => line.replace(/^[\s>#*_`~-]+/, "").replace(/[*_`]+/g, "").trim();

export const ACCEPT = "Accept it as is";
export const AGAIN = "Go another round";
export const DROP = "Drop it";

// --- A review ----------------------------------------------------------------

export type Check = { ok: boolean; text: string };
export type Review = { stated: Verdict; checks: Check[]; findings: Finding[] };

const HEAD = /^(verdict|acceptance|findings?|issues|notes?|summary|recommendations?)\b[^a-z]*$/i;
const LEAD = "^(?:\\d+[.)]\\s*|[-•]\\s*)?";
// "[HIGH] title" or "(medium) title": a level in brackets counts anywhere in a review.
const BRACKETED = new RegExp(`${LEAD}[\\[(]\\s*(${SEV_WORD})\\s*[\\])]\\s*[:\\-–—.]?\\s*(.+)$`, "i");
// "High: title" or "LOW - title": a bare level counts only under FINDINGS, so prose elsewhere isn't a finding.
const LABELLED = new RegExp(`${LEAD}(${SEV_WORD})\\s*(?:severity\\s*)?[:\\-–—]\\s+(.+)$`, "i");

function findingOn(line: string, loose: boolean): Finding | null {
  const m = BRACKETED.exec(bare(line)) ?? (loose ? LABELLED.exec(bare(line)) : null);
  if (!m) return null;
  const [title, ...rest] = m[2].split(/\s+[—–]\s+|\s+-\s+|:\s+/);
  return { sev: SEVS[m[1].toLowerCase()], title: title.trim().slice(0, 200), ...(rest.length ? { detail: rest.join(" - ").trim().slice(0, 1200) } : {}) };
}

function checkOn(line: string): Check | null {
  const l = line.replace(/^[\s>]+/, "");
  const box = /^(?:[-*•]|\d+[.)])?\s*\[([ xX✓✔✗✘]?)\]\s*(.+)$/.exec(l);
  if (box) return { ok: /[xX✓✔]/.test(box[1]), text: box[2].trim().slice(0, 400) };
  const mark = /^(?:[-*•]|\d+[.)])?\s*(✅|☑|❌|⛔)️?\s*(.+)$/u.exec(l);
  return mark ? { ok: mark[1] === "✅" || mark[1] === "☑", text: mark[2].trim().slice(0, 400) } : null;
}

export function readReview(text: string): Review {
  const lines = text.replace(/\r/g, "").split("\n");
  const v = lines.map(bare).map((l) => /^verdict\b[^a-z]*\b(pass|fail)/i.exec(l)).find(Boolean);
  const stated: Verdict = v ? (v[1].toLowerCase() === "pass" ? "pass" : "fail") : "none";
  const checks = lines.flatMap((l) => checkOn(l) ?? []);

  const findings: Finding[] = [];
  let inside = false; // under the FINDINGS heading
  let open: Finding | null = null;
  for (const line of lines) {
    const b = bare(line);
    if (/^(findings?|issues)\b/i.test(b)) inside = true;
    else if (inside && HEAD.test(b)) inside = false;
    const f = findingOn(line, inside);
    if (f) {
      findings.push(f);
      open = f;
    } else if (open && inside && /^\s{2,}\S/.test(line) && !/^\s*(?:\d+[.)]|[-*•])\s/.test(line)) {
      // An indented line under a finding is the rest of its detail.
      open.detail = `${open.detail ? `${open.detail} ` : ""}${line.trim()}`.slice(0, 1200);
    } else if (line.trim()) open = null;
  }
  findings.sort((a, b) => RANK[a.sev] - RANK[b.sev]);
  return { stated, checks, findings };
}

// Whether a review counts, and as what. A pass has to be earned: every acceptance item ticked, and nothing
// serious listed. "Looks good" on its own is not a verdict.
export function weigh(text: string, items: number): { verdict: Verdict; why?: string; ticked: number; findings: Finding[] } {
  const r = readReview(text);
  const ticked = r.checks.filter((c) => c.ok).length;
  const open = r.checks.filter((c) => !c.ok).length;
  const serious = r.findings.filter((f) => f.sev !== "low").length;
  const out = (verdict: Verdict, why?: string) => ({ verdict, ...(why ? { why } : {}), ticked, findings: r.findings });
  if (r.stated === "none") return out("none", "no VERDICT line");
  if (r.stated === "fail") return out("fail", !serious && !open && !r.findings.length ? "failed it without listing a finding" : undefined);
  if (open) return out("fail", `said PASS but left ${open} acceptance ${open > 1 ? "items" : "item"} unticked`);
  if (serious) return out("fail", `said PASS but listed ${serious} HIGH or MEDIUM ${serious > 1 ? "findings" : "finding"}`);
  if (items && ticked < items) return out("none", `said PASS but ticked ${ticked} of ${items} acceptance items`);
  return out("pass");
}

// --- The count -----------------------------------------------------------------

export type Turned = { agent: string; text: string | null; via?: string };

// Proven means two passes, at least one from a different AI than the coder, and nobody failing it.
export function judge(reviews: Turned[], coderVia: string | undefined, items: number): { result: Result; reviews: Weighed[] } {
  const rows: Weighed[] = reviews.map((r) => {
    const same = !!r.via && !!coderVia && r.via === coderVia;
    if (r.text === null) return { agent: r.agent, verdict: "none" as Verdict, why: "didn't review", via: r.via, same, findings: [] };
    return { agent: r.agent, ...weigh(r.text, items), via: r.via, same };
  });
  const passes = rows.filter((r) => r.verdict === "pass");
  const fails = rows.filter((r) => r.verdict === "fail");
  const result: Result = fails.length ? (passes.length ? "split" : "fail") : passes.length >= 2 && passes.some((r) => !r.same) ? "pass" : "short";
  return { result, reviews: rows };
}

const count = (fs: Finding[]) => {
  const n = (s: Sev) => fs.filter((f) => f.sev === s).length;
  const parts = (["high", "medium", "low"] as Sev[]).filter(n).map((s) => `${n(s)} ${s}`);
  return parts.length ? parts.join(", ") : "nothing listed";
};
export const verdictWord = (v: Verdict) => (v === "pass" ? "PASS" : v === "fail" ? "FAIL" : "NO VERDICT");
export const resultWord = (r: Result) => (r === "pass" ? "PROVEN" : r === "split" ? "SPLIT" : r === "short" ? "NOT PROVEN" : "FAILED");

// The count written out, for the agents who read the conversation and for anyone carrying an order by hand.
export function tallyText(result: Result, round: number, cap: number, rows: Weighed[], name: (id: string) => string, coder: string, owner: string) {
  const head = `Proof, round ${round} of ${cap}: ${resultWord(result)}.`;
  const lines = rows.map((r) => `- ${name(r.agent)}: ${verdictWord(r.verdict)}${r.why ? ` (${r.why})` : ""}${r.same ? ` [same AI as ${name(coder)}]` : ""}. Findings: ${count(r.findings)}.`);
  const found = rows
    .filter((r) => r.findings.length)
    .map((r) => `${name(r.agent)} found:\n${r.findings.map((f, n) => `${n + 1}. [${f.sev.toUpperCase()}] ${f.title}${f.detail ? ` - ${f.detail}` : ""}`).join("\n")}`);
  const then =
    result === "pass"
      ? "Two reviewers passed it and nobody failed it."
      : result === "short"
        ? `Not enough reviewers gave a verdict that counts, so it stops here for ${owner}.`
        : round >= cap
          ? `That was the last round, so it stops here for ${owner}.`
          : `${result === "split" ? "The reviewers disagree. " : ""}Back to ${name(coder)} for round ${round + 1}.`;
  return [head, lines.join("\n"), ...found, then].join("\n\n");
}

export const shortLine = (rows: Weighed[], name: (id: string) => string) => rows.map((r) => `${name(r.agent)} ${verdictWord(r.verdict)}${r.findings.length ? ` (${count(r.findings)})` : ""}`).join(", ");

// --- A stop --------------------------------------------------------------------

export type Asked = { happened: string; need: string; options: string[]; recommend: string | null; why: string | null };

// The coder's way of stopping: a reply that opens with NEEDS YOU and lays out the decision.
export function readStop(text: string): Asked | null {
  const lines = text.replace(/\r/g, "").split("\n");
  const first = lines.findIndex((l) => l.trim());
  if (first < 0 || !/^needs you\b/i.test(bare(lines[first]))) return null;
  const body = lines.slice(first + 1);
  const LABELS: [keyof Asked | "options", RegExp][] = [
    ["happened", /^what happened\s*[:\-–—]?\s*(.*)$/i],
    ["need", /^what i need(?: from you)?\s*[:\-–—]?\s*(.*)$/i],
    ["options", /^options?\s*[:\-–—]?\s*(.*)$/i],
    ["recommend", /^(?:i\s+)?recommend(?:ation|ed|s)?\s*[:\-–—]?\s*(.*)$/i],
  ];
  const got: Record<string, string[]> = {};
  let at = "happened";
  for (const line of body) {
    const hit = LABELS.map(([k, re]) => [k, re.exec(bare(line))] as const).find(([, m]) => m);
    if (hit) {
      at = hit[0];
      if (hit[1]![1]) (got[at] ??= []).push(hit[1]![1]);
    } else if (line.trim()) (got[at] ??= []).push(line.trim());
  }
  const join = (k: string) => (got[k] ?? []).join(" ").trim();
  const options = (got.options ?? [])
    .map((l) => l.replace(/^(?:\d+[.)]|[-*•]|[a-d][.)])\s*/i, "").replace(/[*_`]+/g, "").trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((o) => o.slice(0, 300));
  const rec = join("recommend").replace(/[*_`]+/g, "");
  let recommend: string | null = null;
  let why: string | null = null;
  if (rec) {
    const [pick, ...reason] = rec.split(/\s+because\s+|\s+[—–]\s+|\s+-\s+|:\s+/i);
    why = reason.join(" - ").trim().slice(0, 600) || null;
    const flat = (t: string) => t.toLowerCase().replace(/\W+/g, " ").trim();
    const n = /^(?:option\s*)?#?(\d+)\b/i.exec(pick.trim());
    // By number, by the option's own words, or (when no options were listed) whatever was recommended.
    if (n) recommend = options[Number(n[1]) - 1] ?? null;
    else if (options.length) recommend = options.find((o) => flat(o) === flat(pick)) ?? options.find((o) => flat(pick).includes(flat(o))) ?? null;
    else recommend = pick.trim().slice(0, 300) || null;
  }
  const happened = join("happened").slice(0, 1500);
  const need = join("need").slice(0, 1500);
  return { happened: happened || (need ? "" : text.trim().slice(0, 1500)), need: need || "A decision.", options, recommend, why };
}

// --- What each role is told ------------------------------------------------------

const STOP_RULE = (owner: string) =>
  `If a choice here belongs to ${owner} (spending money, deleting or sending something, picking between real alternatives, anything the request doesn't settle), do not guess. Reply with exactly this and nothing else:
NEEDS YOU
What happened: <one or two sentences>
What I need: <the decision>
Options:
1. <an option>
2. <another option>
Recommend: <the number you'd pick> because <why>`;

const listed = (items: string[]) => items.map((a, n) => `${n + 1}. ${a}`).join("\n");

export function coderBrief(o: { owner: string; round: number; cap: number; acceptance: string[]; rules: string | null }) {
  const done = o.acceptance.length ? `\n\nDone means:\n${listed(o.acceptance)}\nEnd with a short "Acceptance" list saying how each item is met.` : "";
  const house = o.rules ? `\n\nHouse rules for this project. Follow them:\n${o.rules}` : "";
  const job =
    o.round === 1
      ? `This is a Proof round, and you are the coder. Give the complete piece of work ${o.owner} asked for, not an outline, plus a short note on how you know it works. Reviewers from other AIs will check it blind. It passes only if two of them pass it and none fails it.`
      : `This is round ${o.round} of ${o.cap} of a Proof round, and you are the coder. The reviewers did not pass your last version; their reviews and the count are in the conversation. Fix every HIGH and MEDIUM finding and say, finding by finding, what you changed. If a finding is wrong, say why instead of changing the work. Give the complete revised work, not a diff.`;
  return `${job}${done}${house}\n\n${STOP_RULE(o.owner)}`;
}

export function reviewerBrief(o: { owner: string; coder: string; round: number; acceptance: string[]; rules: string | null }) {
  const again = o.round > 1 ? ` Earlier findings are in the counts above: check that each one was really fixed, and don't pass it on the coder's word.` : "";
  const accept = o.acceptance.length
    ? `ACCEPTANCE:\n- [x] <the item, in a few words> - <evidence: where in the work it is met>\n- [ ] <the item> - <what is missing>\n`
    : "";
  const list = o.acceptance.length
    ? `\n\nThe acceptance list. Tick an item only with evidence, and list every item:\n${listed(o.acceptance)}`
    : `\n\nThere is no acceptance list for this one, so leave ACCEPTANCE out and judge it against the request.`;
  const house = o.rules ? `\n\nHouse rules for this project. Breaking one is a finding:\n${o.rules}` : "";
  return `This is a Proof round, and you are a blind reviewer: you can't see the other reviewers and they can't see you. Review ${o.coder}'s latest reply against what ${o.owner} asked for in this conversation. Look for bugs, security holes, missed requirements and wrong assumptions. Do not rewrite the work.${again}

Reply in exactly this shape:
VERDICT: PASS or FAIL
${accept}FINDINGS:
1. [HIGH] <short title> - <what is wrong, and where>
2. [MEDIUM] <short title> - <what is wrong, and where>
3. [LOW] <short title> - <what is wrong, and where>

FAIL it if any acceptance item is not met, or if there is any HIGH or MEDIUM finding. LOW findings alone are still a PASS. If there is nothing to find, write "FINDINGS: none". A reply without the VERDICT line${o.acceptance.length ? " and the ticked list" : ""} does not count as a review.${list}${house}`;
}
