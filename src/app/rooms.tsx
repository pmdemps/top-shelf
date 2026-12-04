"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bottle, CellarScene, Icon } from "./art";
import { Md, ago, api, type AgentInfo, type BarState, type Go, type Seed, type Stop, type Task, type Thread } from "./ui";

// --- The Empties: every conversation you've finished ------------------------

export function Empties({ current, open, gone }: { current: string | null; open: (id: string | null) => void; gone: (id: string) => void }) {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(
    (query: string) =>
      api<{ threads: Thread[] }>(`/api/empties${query ? `?q=${encodeURIComponent(query)}` : ""}`).then(
        (r) => setThreads(r.threads),
        (e) => setErr((e as Error).message),
      ),
    [],
  );
  useEffect(() => {
    const t = setTimeout(() => load(q.trim()), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, load]);

  async function act(body: { action: string; id: string; title?: string; pinned?: boolean }) {
    setErr("");
    try {
      await api("/api/empties", body);
      if (body.action === "delete") gone(body.id);
      setMenu(null);
      setNaming(null);
      setSure(false);
      await load(q.trim());
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <main className="room pad">
      <h1 className="h-sign text-4xl">The Empties</h1>
      <p className="text-sage text-sm mt-1">Every bottle you&apos;ve finished. Tap one to pick it back up.</p>
      <div className="flex gap-2 mt-4">
        <label className="relative flex-1">
          <Icon name="search" className="w-4 h-4 absolute left-3 top-[15px] text-sage" />
          <input className="field pl-9" placeholder="Search what was said" aria-label="Search conversations" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button className="btn btn-amber shrink-0" onClick={() => open(null)}>
          <Icon name="plus" className="w-4 h-4" />
          Fresh glass
        </button>
      </div>
      {err && <p className="text-bad text-sm mt-3">{err}</p>}
      {threads?.length === 0 && <p className="text-sage text-sm mt-8 text-center">{q ? "Nothing matches that." : "No empties yet. Go pour something."}</p>}
      <ul className="mt-4 divide-y divide-line">
        {(threads ?? []).map((t) => (
          <li key={t.id} className="py-3">
            <div className="flex items-start gap-2">
              <button className="flex-1 min-w-0 text-left" onClick={() => open(t.id)}>
                <span className="flex items-center gap-2">
                  {t.pinned && <Icon name="pin" className="w-4 h-4 text-brass shrink-0" />}
                  <span className="font-semibold truncate">{t.title}</span>
                  {t.id === current && <span className="pill good">open</span>}
                </span>
                <span className="block text-sm text-sage truncate mt-0.5">{t.preview}</span>
                <span className="flex items-center gap-2 mt-1.5 text-xs text-sage">
                  <span className="flex grayscale opacity-55">
                    {t.agents.slice(0, 6).map((a) => (
                      <Bottle key={a} kind={a} className="h-6 w-auto -mr-0.5" />
                    ))}
                  </span>
                  {ago(t.updated_at)}
                </span>
              </button>
              <button
                className="p-2 text-sage"
                aria-label={`More for ${t.title}`}
                aria-expanded={menu === t.id}
                onClick={() => {
                  setMenu(menu === t.id ? null : t.id);
                  setNaming(null);
                  setSure(false);
                }}
              >
                <Icon name="more" />
              </button>
            </div>
            {menu === t.id &&
              (naming === t.id ? (
                <form
                  className="flex gap-2 mt-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act({ action: "rename", id: t.id, title });
                  }}
                >
                  <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="New name" autoFocus />
                  <button className="btn btn-amber">Save</button>
                </form>
              ) : (
                <div className="flex gap-2 mt-2">
                  <button className="btn btn-sm" onClick={() => act({ action: "pin", id: t.id, pinned: !t.pinned })}>
                    <Icon name="pin" className="w-4 h-4" />
                    {t.pinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setNaming(t.id);
                      setTitle(t.title);
                    }}
                  >
                    <Icon name="pencil" className="w-4 h-4" />
                    Rename
                  </button>
                  <button className="btn btn-sm" onClick={() => (sure ? act({ action: "delete", id: t.id }) : setSure(true))}>
                    <Icon name="trash" className="w-4 h-4" />
                    {sure ? "Yes, delete it" : "Delete"}
                  </button>
                </div>
              ))}
          </li>
        ))}
      </ul>
    </main>
  );
}

// --- The Tab: what every agent has open, written up as a bar check ----------

const pourLine = (a: AgentInfo) =>
  a.pour.kind === "byob" ? "BYOB" : a.pour.well ? "well pour" : a.pour.kind === "direct" ? "top shelf" : a.pour.kind === "gateway" ? "house account" : "not stocked";
const BY_HAND = ["queued", "working", "done", "blocked"];
// Not a status of its own: a job needs you while its agent has a question open on it.
const NEEDS = "needs you";

export function TabRoom({ state, go, prove }: { state: BarState; go: Go; prove: (job: Seed) => void }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [means, setMeans] = useState(""); // the open job's "done means" list, one item per line, as it's being edited
  const [err, setErr] = useState("");

  const load = useCallback(
    () =>
      api<{ tasks: Task[]; stops: Stop[] }>("/api/tab").then(
        (r) => {
          setTasks(r.tasks);
          setStops(r.stops ?? []);
        },
        (e) => setErr((e as Error).message),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  // A change sends only what changed; the hub keeps the rest of the job as it was.
  const save = (body: Partial<Task>) => {
    setErr("");
    return api("/api/tab", body).then(load, (e) => setErr((e as Error).message));
  };
  const name = (id: string) => state.agents.find((a) => a.id === id)?.name ?? id;
  const waitsOn = (t: Task) => t.blocked_by.flatMap((id) => tasks.filter((x) => x.id === id && x.status !== "done"));
  // True when job `from` waits on job `target`, directly or down the line. Such a job can't be made a blocker of `target`.
  const leadsTo = (from: string, target: string, seen = new Set<string>()): boolean => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (tasks.find((x) => x.id === from)?.blocked_by ?? []).some((x) => leadsTo(x, target, seen));
  };
  const toggle = (t: Task) => {
    setOpenId(openId === t.id ? null : t.id);
    setMeans(t.acceptance.join("\n"));
  };

  return (
    <main className="room room-tab pad">
      <h1 className="h-sign text-4xl">The Tab</h1>
      <p className="text-sm mt-1 text-[#dccbab]">What every agent has open. Tap a line to say what done means, what it waits on, or to prove it.</p>
      {err && <p className="text-bad text-sm mt-2">{err}</p>}
      <div className="grid gap-5 mt-4 sm:grid-cols-2">
        {state.agents.map((a) => {
          const mine = tasks.filter((t) => t.agent_id === a.id);
          return (
            <div key={a.id} style={{ filter: "drop-shadow(0 7px 9px rgba(0,0,0,.5))" }}>
              <section className="check">
                <div className="flex items-end gap-2.5">
                  <Bottle kind={a.id} className="h-11 w-auto" />
                  <div className="flex-1 min-w-0">
                    <h2 className="h-sign text-[26px]">{a.name}</h2>
                    <div className="text-[11.5px] truncate">{a.role}</div>
                  </div>
                  <button className="text-[11.5px] underline" onClick={() => go("backbar", a.provider)}>
                    {pourLine(a)}
                  </button>
                </div>
                <div className="border-t border-dashed border-current opacity-40 my-2.5" />
                {!mine.length && <p className="opacity-60">Nothing open.</p>}
                {mine.map((t) => {
                  const waits = waitsOn(t);
                  const asked = stops.filter((s) => s.task === t.id).reverse();
                  const needsYou = asked.some((s) => !s.answered_at);
                  const others = tasks.filter((x) => x.id !== t.id && (x.status !== "done" || t.blocked_by.includes(x.id)) && !leadsTo(x.id, t.id));
                  return (
                    <div key={t.id} className="py-0.5">
                      <div className="flex items-baseline">
                        <button
                          className={`min-w-0 text-left [overflow-wrap:anywhere] ${t.status === "done" ? "line-through opacity-60" : ""}`}
                          aria-expanded={openId === t.id}
                          onClick={() => toggle(t)}
                        >
                          {t.title}
                        </button>
                        <span className="dots" />
                        <select
                          className="bg-transparent font-bold uppercase text-[13px]"
                          aria-label={`Status of ${t.title}`}
                          value={needsYou ? NEEDS : t.status}
                          onChange={(e) => e.target.value !== NEEDS && save({ id: t.id, status: e.target.value })}
                        >
                          {(needsYou ? [NEEDS, ...BY_HAND.filter((s) => s !== "blocked")] : BY_HAND).map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                        <button className="pl-2 text-lg leading-none" aria-label={`Remove ${t.title}`} onClick={() => api(`/api/tab?id=${t.id}`, undefined, "DELETE").then(load)}>
                          ×
                        </button>
                      </div>
                      {(needsYou || waits.length > 0 || t.acceptance.length > 0) && openId !== t.id && (
                        <div className="text-[11.5px] opacity-75 flex flex-wrap gap-x-3">
                          {needsYou && (
                            <button className="underline font-bold" onClick={() => go("round")}>
                              waiting on your answer
                            </button>
                          )}
                          {waits.length > 0 && <span>waits on: {waits.map((x) => x.title).join(", ")}</span>}
                          {t.acceptance.length > 0 && <span>done means {t.acceptance.length}</span>}
                        </div>
                      )}
                      {openId === t.id && (
                        <div className="jobcard">
                          {needsYou && (
                            <button className="btn btn-amber btn-sm w-full" onClick={() => go("round")}>
                              {a.name} is waiting on your answer
                            </button>
                          )}
                          <label className="block">
                            <b>Done means</b> <span className="opacity-60">one item per line</span>
                            <textarea className="field mt-1" rows={3} value={means} onChange={(e) => setMeans(e.target.value)} placeholder={"Rejects a wrong password\nHas a test for the lockout"} />
                          </label>
                          {others.length > 0 && (
                            <fieldset>
                              <legend>
                                <b>Waits on</b> <span className="opacity-60">can&apos;t start until these are done</span>
                              </legend>
                              {others.map((x) => (
                                <label key={x.id} className="flex items-baseline gap-2 py-0.5">
                                  <input
                                    type="checkbox"
                                    checked={t.blocked_by.includes(x.id)}
                                    onChange={(e) => save({ id: t.id, blocked_by: e.target.checked ? [...t.blocked_by, x.id] : t.blocked_by.filter((b) => b !== x.id) })}
                                  />
                                  <span className={`[overflow-wrap:anywhere] ${x.status === "done" ? "line-through opacity-60" : ""}`}>
                                    {x.title} <span className="opacity-60">({name(x.agent_id)})</span>
                                  </span>
                                </label>
                              ))}
                            </fieldset>
                          )}
                          {asked.length > 0 && (
                            <div>
                              <b>Asked and answered</b>
                              {asked.map((s) => (
                                <p key={s.id} className="mt-1 [overflow-wrap:anywhere]">
                                  Q: {s.need}
                                  <br />
                                  <span className="opacity-75">{s.answered_at ? `A: ${s.answer} (${ago(s.answered_at)})` : "Not answered yet."}</span>
                                </p>
                              ))}
                            </div>
                          )}
                          {t.note && (
                            <div>
                              <b>Notes</b>
                              <p className="whitespace-pre-wrap [overflow-wrap:anywhere] mt-1 max-h-56 overflow-y-auto">{t.note}</p>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <button className="btn btn-sm" onClick={() => save({ id: t.id, acceptance: means.split("\n").map((l) => l.trim()).filter(Boolean) })}>
                              Save
                            </button>
                            {t.status !== "done" && (
                              <button
                                className="btn btn-amber btn-sm"
                                onClick={() => prove({ job: t.id, title: t.title, acceptance: means.trim(), text: [t.title, t.note].filter(Boolean).join("\n\n").slice(0, 6000) })}
                              >
                                Prove it at the Bar
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {adding === a.id ? (
                  <form
                    className="flex gap-2 mt-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!title.trim()) return;
                      void save({ agent_id: a.id, title, status: "queued" });
                      setTitle("");
                      setAdding(null);
                    }}
                  >
                    <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`What's ${a.name} on?`} aria-label={`New line for ${a.name}`} />
                    <button className="btn">Add</button>
                  </form>
                ) : (
                  <button
                    className="mt-2.5 underline"
                    onClick={() => {
                      setAdding(a.id);
                      setTitle("");
                    }}
                  >
                    + add a line
                  </button>
                )}
              </section>
            </div>
          );
        })}
      </div>
    </main>
  );
}

// --- The Cellar: what every agent should know --------------------------------

type Note = { id: string; title: string; body: string };

export function Cellar() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [dark, setDark] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(() => api<{ notes: Note[] }>("/api/cellar").then((r) => setNotes(r.notes), (e) => setErr((e as Error).message)), []);
  useEffect(() => {
    void load();
  }, [load]);

  async function lay() {
    if (!title.trim() || !body.trim()) return setErr("It needs a name and a note.");
    setErr("");
    try {
      await api("/api/cellar", { title, body });
      setTitle("");
      setBody("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <main className="room room-cellar">
      <CellarScene dark={dark} onLantern={() => setDark(!dark)} />
      <div className="pad">
        <h1 className="h-sign text-4xl">The Cellar</h1>
        <p className="text-sm mt-1 text-[#d3cabb]">
          Lay down what every agent should know. It&apos;s handed to all of them before they answer, so you only explain things once. Keep work material out of
          here.
        </p>
        <div className="paper p-3.5 mt-4 space-y-2">
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name it, like House rules" aria-label="Note name" />
          <textarea className="field" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What should every agent know?" aria-label="Note" />
          <button className="btn btn-amber" onClick={lay}>
            Lay it down
          </button>
          {err && <p className="text-sm text-[#a3392b]">{err}</p>}
        </div>
        {notes.map((n) => (
          <article key={n.id} className="paper p-3.5 mt-3">
            <div className="flex items-start gap-2">
              <h2 className="h-sign text-2xl flex-1 min-w-0 [overflow-wrap:anywhere]">{n.title}</h2>
              <button className="text-2xl leading-none px-1" aria-label={`Remove ${n.title}`} onClick={() => api(`/api/cellar?id=${n.id}`, undefined, "DELETE").then(load)}>
                ×
              </button>
            </div>
            <p className="text-sm whitespace-pre-wrap mt-1 [overflow-wrap:anywhere]">{n.body}</p>
          </article>
        ))}
      </div>
    </main>
  );
}

// --- Last Call: the last 24 hours, boiled down --------------------------------

export function LastCall({ house, say }: { house: boolean; say: (s: string) => void }) {
  const [data, setData] = useState<{ summary: string; tab: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [err, setErr] = useState("");
  const rings = useRef({ n: 0, at: 0 });

  async function ring() {
    // Three rings in a row and the lights come up.
    const now = Date.now();
    rings.current = now - rings.current.at < 1500 ? { n: rings.current.n + 1, at: now } : { n: 1, at: now };
    if (rings.current.n === 3) {
      setClosing(true);
      say("Closing time. Chairs up, lights down.");
      setTimeout(() => setClosing(false), 3800);
    }
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      setData(await api("/api/lastcall"));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="room room-lastcall pad text-center">
      <h1 className={`neon mt-6 ${closing ? "closing" : ""}`}>Last Call</h1>
      <p className="text-sage text-sm mt-5 max-w-sm mx-auto">
        The last 24 hours, boiled down. {house ? "Moonshine pulls this same brief." : "No AI is stocked to write it up yet, so you'll get the plain count."}
      </p>
      <button className="btn btn-amber mt-5 mx-auto" onClick={ring}>
        <Icon name="bell" />
        {busy ? "Ringing" : "Ring the bell"}
      </button>
      {err && <p className="text-bad text-sm mt-3">{err}</p>}
      {data && (
        <div className="text-left mt-6 space-y-3">
          <div className="border border-[#5a2a26] bg-[#150d0e] rounded-lg p-4">
            <Md>{data.summary}</Md>
          </div>
          <pre className="border border-line rounded-lg p-4 text-xs whitespace-pre-wrap text-sage font-mono">{data.tab}</pre>
        </div>
      )}
    </main>
  );
}
