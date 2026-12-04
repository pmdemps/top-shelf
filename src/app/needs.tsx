"use client";
// Your Round: what is waiting on you. An agent that hits a call that's yours stops and asks; the answer is one tap.
import { useCallback, useEffect, useState } from "react";
import { Bartender, Bottle } from "./art";
import { ago, api, type BarState, type Finding, type Go, type Open, type Stop, type Task, type Weighed } from "./ui";

type Score = { agent: string; reviews: number; pass: number; fail: number; none: number; findings: number; real: number; noise: number };
type Needs = {
  stops: Stop[];
  stale: Task[];
  count: number;
  score: { reviewers: Score[]; stops: { answered: number; offered: number; took: number; median_minutes: number | null } };
};

const WORD = { pass: "PASS", fail: "FAIL", none: "NO VERDICT" } as const;
const TONE = { pass: "good", fail: "bad", none: "warn" } as const;
export const RESULT: Record<string, { word: string; tone: string }> = {
  pass: { word: "PROVEN", tone: "good" },
  fail: { word: "FAILED", tone: "bad" },
  split: { word: "SPLIT", tone: "warn" },
  short: { word: "NOT PROVEN", tone: "warn" },
};

// The reviewers of one round, side by side: each one's verdict, why it counted or didn't, and what it found.
// With onMark, every finding can be marked a real catch or noise, which feeds the scorecard.
export function Verdicts({ reviews, name, onMark }: { reviews: Weighed[]; name: (id: string) => string; onMark?: (review: string, index: number, mark: Finding["mark"]) => void }) {
  return (
    <div className={`grid gap-2 ${reviews.length > 1 ? "sm:grid-cols-2" : ""}`}>
      {reviews.map((r) => (
        <section key={r.agent} className="verdict" data-verdict={r.verdict}>
          <div className="flex items-center gap-2">
            <Bottle kind={r.agent} className="h-8 w-auto shrink-0" />
            <b className="h-sign text-xl flex-1 min-w-0 truncate">{name(r.agent)}</b>
            <span className={`pill ${TONE[r.verdict]}`}>{WORD[r.verdict]}</span>
          </div>
          {(r.why || r.same) && (
            <p className="text-xs mt-1 opacity-75">
              {[r.why, r.same ? "same AI as the coder" : ""].filter(Boolean).join(". ")}
            </p>
          )}
          {!r.findings.length && <p className="text-sm mt-1.5 opacity-60">Nothing listed.</p>}
          <ol className="mt-1.5 space-y-1.5">
            {r.findings.map((f, n) => (
              <li key={n} className="text-sm [overflow-wrap:anywhere]">
                <span className={`sev sev-${f.sev}`}>{f.sev}</span> <b>{f.title}</b>
                {f.detail && <span className="opacity-80"> {f.detail}</span>}
                {onMark && r.id && (
                  <span className="flex gap-1.5 mt-1">
                    {(["real", "noise"] as const).map((m) => (
                      <button key={m} className="mark" aria-pressed={f.mark === m} onClick={() => onMark(r.id!, n, f.mark === m ? null : m)}>
                        {m === "real" ? "Real catch" : "Noise"}
                      </button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

const quiet = (iso: string) => {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  return h < 1 ? "under an hour" : h === 1 ? "an hour" : h < 48 ? `${h} hours` : `${Math.floor(h / 24)} days`;
};

export function YourRound({ state, go, open, say, counted }: { state: BarState; go: Go; open: Open; say: (s: string) => void; counted: (n: number) => void }) {
  const [data, setData] = useState<Needs | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const name = (id: string) => state.agents.find((a) => a.id === id)?.name ?? id;

  const load = useCallback(
    () =>
      api<Needs>("/api/needs").then(
        (r) => {
          setData(r);
          counted(r.count);
        },
        (e) => setErr((e as Error).message),
      ),
    [counted],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function answer(s: Stop, text: string) {
    if (!text.trim() || busy) return;
    setBusy(s.id);
    setErr("");
    try {
      const r = await api<{ thread?: string; run?: boolean }>("/api/needs", { action: "answer", id: s.id, answer: text });
      // A proof round that was told to go again is poured at the Bar, so head there.
      if (r.thread && r.run) return open(r.thread, false, true);
      say(s.kind === "job" ? `Answered. ${name(s.agent)} sees it the next time it checks its jobs.` : "Answered.");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  const move = (t: Task, status: string) => api("/api/tab", { id: t.id, status }).then(load, (e) => setErr((e as Error).message));

  const sc = data?.score;
  return (
    <main className="room room-round pad">
      <h1 className="h-sign text-4xl">Your Round</h1>
      <p className="text-sage text-sm mt-1">What needs you. An agent that hits a call that&apos;s yours stops and asks here instead of guessing.</p>
      {err && <p className="text-bad text-sm mt-3">{err}</p>}

      {data && !data.count && (
        <div className="text-center pt-8">
          <Bartender className="w-20 h-20 mx-auto" />
          <p className="h-sign text-3xl mt-3">Nothing needs you</p>
          <p className="text-sage text-sm mt-2 max-w-xs mx-auto">The bar&apos;s running itself. Questions, failed proofs and jobs that go quiet land here.</p>
        </div>
      )}

      {(data?.stops ?? []).map((s) => (
        <article key={s.id} className="paper p-4 mt-4">
          <div className="flex items-center gap-2.5">
            <Bottle kind={s.agent} className="h-11 w-auto shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-xs opacity-70">
                {name(s.agent)} {s.detail?.type === "failed" ? "couldn't get it past proof" : "stopped to ask"} · {ago(s.asked_at)}
              </div>
              <h2 className="h-sign text-2xl [overflow-wrap:anywhere]">{s.title}</h2>
            </div>
          </div>
          {s.happened && <p className="text-sm mt-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{s.happened}</p>}
          <p className="font-semibold mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{s.need}</p>
          {s.detail?.reviews?.length ? (
            <div className="mt-3">
              <Verdicts reviews={s.detail.reviews} name={name} />
            </div>
          ) : null}
          <div className="space-y-2 mt-3">
            {s.options.map((o) => {
              const pick = o === s.recommend;
              return (
                <button key={o} className={`btn w-full h-auto py-2.5 text-left justify-start ${pick ? "btn-amber" : ""}`} disabled={!!busy} onClick={() => answer(s, o)}>
                  <span className="flex-1 min-w-0">
                    <span className="block [overflow-wrap:anywhere]">{o}</span>
                    {pick && <span className="block text-xs font-normal mt-0.5 [overflow-wrap:anywhere]">Recommended{s.why ? `: ${s.why}` : ""}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <form
            className="flex gap-2 mt-2"
            onSubmit={(e) => {
              e.preventDefault();
              void answer(s, typed[s.id] ?? "");
            }}
          >
            <input
              className="field"
              value={typed[s.id] ?? ""}
              onChange={(e) => setTyped({ ...typed, [s.id]: e.target.value })}
              placeholder={s.options.length ? "Or say something else" : "Your answer"}
              aria-label={`Your own answer for ${s.title}`}
            />
            <button className="btn shrink-0" disabled={!!busy || !(typed[s.id] ?? "").trim()}>
              {busy === s.id ? "Sending" : "Send"}
            </button>
          </form>
          <div className="flex gap-4 mt-2.5 text-xs">
            {s.thread && (
              <button className="underline" onClick={() => open(s.thread)}>
                Read the conversation
              </button>
            )}
            {s.task && (
              <button className="underline" onClick={() => go("tab")}>
                See the job on the Tab
              </button>
            )}
          </div>
        </article>
      ))}

      {!!data?.stale.length && (
        <section className="mt-6">
          <h2 className="h-sign text-2xl">Gone quiet</h2>
          <p className="text-sage text-sm">Marked as working, but nobody has touched them in a while.</p>
          {data.stale.map((t) => (
            <div key={t.id} className="paper p-3.5 mt-3">
              <div className="flex items-center gap-2.5">
                <Bottle kind={t.agent_id} className="h-9 w-auto shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold [overflow-wrap:anywhere]">{t.title}</div>
                  <div className="text-xs opacity-70">
                    {name(t.agent_id)} · no update for {quiet(t.updated_at)}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-2.5">
                <button className="btn btn-sm" onClick={() => move(t, "working")}>
                  Still going
                </button>
                <button className="btn btn-sm" onClick={() => move(t, "done")}>
                  It&apos;s done
                </button>
                <button className="btn btn-sm" onClick={() => move(t, "queued")}>
                  Back in the queue
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {sc && (sc.reviewers.length > 0 || sc.stops.answered > 0) && (
        <details className="mt-7 scorecard">
          <summary className="h-sign text-2xl cursor-pointer">The scorecard</summary>
          {sc.stops.answered > 0 && (
            <p className="text-sm text-sage mt-2">
              You&apos;ve answered {sc.stops.answered} {sc.stops.answered === 1 ? "stop" : "stops"}
              {sc.stops.offered > 0 && `, and took the recommended answer ${sc.stops.took} of ${sc.stops.offered} times`}
              {sc.stops.median_minutes !== null && `. Half were answered within ${sc.stops.median_minutes < 1 ? "a minute" : `${sc.stops.median_minutes} min`}`}.
            </p>
          )}
          {sc.reviewers.length > 0 && (
            <>
              <p className="text-sm text-sage mt-2">Mark findings as a real catch or noise on a proof count, and this shows which reviewer earns its keep.</p>
              <div className="overflow-x-auto mt-2">
                <table className="score">
                  <thead>
                    <tr>
                      <th>Reviewer</th>
                      <th>Reviews</th>
                      <th>Pass</th>
                      <th>Fail</th>
                      <th>No verdict</th>
                      <th>Findings</th>
                      <th>Real</th>
                      <th>Noise</th>
                      <th>Hit rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sc.reviewers.map((r) => (
                      <tr key={r.agent}>
                        <td>{name(r.agent)}</td>
                        <td>{r.reviews}</td>
                        <td>{r.pass}</td>
                        <td>{r.fail}</td>
                        <td>{r.none}</td>
                        <td>{r.findings}</td>
                        <td>{r.real}</td>
                        <td>{r.noise}</td>
                        <td>{r.real + r.noise ? `${Math.round((100 * r.real) / (r.real + r.noise))}%` : "not marked"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </details>
      )}
    </main>
  );
}
