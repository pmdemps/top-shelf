"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { lastAsk, plan } from "@/lib/round";
import { Bartender, Bottle, Icon, TINT } from "./art";
import { Md, api, copyText, readClip, pourLabel, short, type AgentInfo, type BarState, type Go, type Msg, type Thread } from "./ui";

type Byob = { agent: string; app: string; appName: string; order: string; ask?: string | null };
type Turn = { message?: Msg; byob?: Byob };
type Props = { state: BarState; active: boolean; initial: string | null; remember: (id: string) => void; fresh: () => void; go: Go; say: (s: string) => void };

const MODES = [
  { id: "roundtable", label: "Round", hint: "They answer in turn, and each one reads the answers before it." },
  { id: "debate", label: "Debate", hint: "Two rounds, so they can push back on each other." },
  { id: "bartender", label: "Bartender", hint: "They all answer blind, then the Bartender serves the best one." },
];
const canPour = (a: AgentInfo) => ["direct", "gateway", "byob"].includes(a.pour.kind);
// True when the bottom of the conversation is on screen, or close to it.
const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 360;

export function Bar({ state, active, initial, remember, fresh, go, say }: Props) {
  const [tid, setTid] = useState(initial);
  const [boot] = useState(initial); // the conversation to load when The Bar opens; later ones are created here
  const [info, setInfo] = useState<Thread | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const ref = useRef<Msg[]>([]);
  const [picked, setPicked] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ts.picked") ?? "null");
      if (Array.isArray(saved)) return saved;
    } catch {}
    return state.agents.filter(canPour).slice(0, 2).map((a) => a.id);
  });
  const [mode, setMode] = useState("roundtable");
  const [text, setText] = useState("");
  const [pouring, setPouring] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [byob, setByob] = useState<Byob | null>(null);
  const [err, setErr] = useState("");
  const [label, setLabel] = useState<AgentInfo | null>(null);
  const stop = useRef(false);
  const lastTap = useRef({ id: "", at: 0 });
  const list = useRef<HTMLDivElement>(null);
  const opened = useRef(false);

  const [below, setBelow] = useState(""); // who poured out of sight, for the "jump down" chip
  const follow = useRef(true);

  const put = useCallback((next: Msg[]) => {
    const newest = next[next.length - 1];
    follow.current = atEnd() || newest?.author === "you";
    if (!follow.current && next.length > ref.current.length) setBelow(newest.author);
    ref.current = next;
    setMsgs(next);
  }, []);
  const name = (id: string) => (id === "bartender" ? "The Bartender" : (state.agents.find((a) => a.id === id)?.name ?? id));
  const order = state.agents.filter((a) => canPour(a) && picked.includes(a.id)).map((a) => a.id);

  useEffect(() => {
    if (!boot) return;
    api<{ thread: Thread | null; messages: Msg[] }>(`/api/bar?thread=${boot}`)
      .then((r) => {
        if (!r.thread) return fresh();
        setInfo(r.thread);
        put(r.messages);
      })
      .catch((e) => setErr((e as Error).message));
  }, [boot, fresh, put]);

  // Scrolling: open a conversation at its end; after that, bring a new pour to the top of the
  // screen only if you were already at the bottom, so reading an earlier answer isn't interrupted.
  useEffect(() => {
    const on = () => atEnd() && setBelow("");
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    if (!msgs.length || !active) return;
    if (!opened.current) {
      opened.current = true;
      window.scrollTo(0, document.documentElement.scrollHeight);
    } else if (follow.current) list.current?.lastElementChild?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [msgs, active]);
  useEffect(() => {
    if (byob && follow.current) document.getElementById("byob")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [byob]);
  const jump = () => {
    (byob ? document.getElementById("byob") : list.current?.lastElementChild)?.scrollIntoView({ block: "start", behavior: "smooth" });
    setBelow("");
  };

  // Works through whatever the round still owes, one request per pour.
  const run = useCallback(
    async (thread: string) => {
      stop.current = false;
      setRunning(true);
      setErr("");
      try {
        for (;;) {
          const steps = plan(ref.current);
          if (!steps.length || stop.current) break;
          if ("judge" in steps[0]) {
            setPouring(["bartender"]);
            const r = await api<Turn>("/api/bar", { action: "judge", thread });
            if (!r.message) break;
            put([...ref.current, r.message]);
            continue;
          }
          // In bartender mode everyone answers at once; otherwise one at a time.
          const blind = ref.current[lastAsk(ref.current)].meta?.mode === "bartender";
          const batch = (blind ? steps : [steps[0]]).flatMap((s) => ("agent" in s ? [s.agent] : []));
          setPouring(batch);
          const rs = await Promise.all(batch.map((agent) => api<Turn>("/api/bar", { action: "turn", thread, agent })));
          const got = rs.flatMap((r) => (r.message ? [r.message] : []));
          if (got.length) put([...ref.current, ...got]);
          else {
            // Only BYOB bottles are left: hand the next order to the person.
            setByob(rs.find((r) => r.byob)?.byob ?? null);
            follow.current = atEnd();
            if (!follow.current) setBelow("byob");
            break;
          }
        }
      } catch (e) {
        setErr((e as Error).message);
        api<{ messages: Msg[] }>(`/api/bar?thread=${thread}`).then((r) => put(r.messages), () => {});
      } finally {
        setPouring([]);
        setRunning(false);
      }
    },
    [put],
  );

  // While an order is out, the Claude app may pour it through its connector. Look every few seconds,
  // and straight away when this tab comes back into view.
  useEffect(() => {
    if (!byob || !tid) return;
    const replies = (ms: Msg[]) => ms.slice(lastAsk(ms) + 1).filter((m) => m.author === byob.agent).length;
    let busy = false;
    const look = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const r = await api<{ messages: Msg[] }>(`/api/bar?thread=${tid}`);
        if (r.messages.length > ref.current.length) {
          const filled = replies(r.messages) > replies(ref.current);
          put(r.messages);
          if (filled) {
            setByob(null);
            void run(tid);
          }
        }
      } catch {
      } finally {
        busy = false;
      }
    };
    const t = setInterval(look, 4000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [byob, tid, put, run]);

  async function ask(message: string, m: string, agents: string[]) {
    setErr("");
    setByob(null);
    try {
      const r = await api<{ thread: Thread; message: Msg }>("/api/bar", { action: "say", thread: tid ?? undefined, message, agents, mode: m });
      setTid(r.thread.id);
      setInfo(r.thread);
      remember(r.thread.id);
      put([...ref.current, r.message]);
      void run(r.thread.id);
    } catch (e) {
      setErr((e as Error).message);
      setText(message);
    }
  }

  function send() {
    const message = text.trim();
    if (!message || running) return;
    setText("");
    if (/^cheers[.!]*$/i.test(message)) return say("🥂 Cheers.");
    if (/^make it a double[.!]*$/i.test(message)) {
      const i = lastAsk(ref.current);
      if (i < 0) return say("Nothing to double yet. Ask something first.");
      say("Making it a double: two rounds.");
      return void ask(ref.current[i].content, "debate", ref.current[i].meta?.agents ?? order);
    }
    if (!order.length) {
      setText(message);
      return say("Pick a bottle first.");
    }
    void ask(message, mode, order);
  }

  async function step(body: Record<string, unknown>, drop?: string) {
    if (!tid) return;
    try {
      const r = await api<Turn>("/api/bar", { ...body, thread: tid });
      setByob(null);
      put([...ref.current.filter((m) => m.id !== drop), ...(r.message ? [r.message] : [])]);
      void run(tid);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function tapBottle(a: AgentInfo) {
    const now = Date.now();
    const twice = lastTap.current.id === a.id && now - lastTap.current.at < 380;
    lastTap.current = { id: twice ? "" : a.id, at: now };
    if (!canPour(a)) return go("backbar", a.provider);
    const next = picked.includes(a.id) ? picked.filter((x) => x !== a.id) : [...picked, a.id];
    setPicked(next);
    // A double tap flips the bottle around to its tasting notes (and the two taps cancel out).
    if (twice) setLabel(a);
    try {
      localStorage.setItem("ts.picked", JSON.stringify(next));
    } catch {}
  }

  const owed = !running && !byob && plan(msgs).length > 0;
  const stocked = state.agents.some(canPour);

  return (
    <main className="room">
      <div className="flex-1 px-3.5 pt-3 pb-5 space-y-4 min-w-0">
        {info && (
          <div className="flex items-center gap-2">
            <h1 className="flex-1 min-w-0 truncate text-sm text-sage">{info.title}</h1>
            <button className="btn btn-sm shrink-0" onClick={fresh}>
              <Icon name="plus" className="w-4 h-4" />
              Fresh glass
            </button>
          </div>
        )}
        {!msgs.length && !boot && (
          <div className="text-center pt-5">
            <Bartender className="w-24 h-24 mx-auto" />
            <p className="h-sign text-4xl mt-3">{stocked ? "What'll it be?" : "The shelf is empty"}</p>
            <p className="text-sage text-sm mt-2 max-w-xs mx-auto">
              {stocked ? "Pick your bottles, pick a mode, and ask." : "No AI is stocked yet. It takes a minute, and one of them is free."}
            </p>
            {!stocked && (
              <button className="btn btn-amber mt-4" onClick={() => go("backbar")}>
                Stock the bar
              </button>
            )}
          </div>
        )}
        <div className="msgs space-y-4" ref={list}>
          {msgs.map((m) => (
            <Line key={m.id} m={m} name={name(m.author)} copied={() => say("Copied.")} retry={() => step({ action: "retry", id: m.id }, m.id)} go={go} />
          ))}
        </div>
        {pouring.length > 0 && (
          <p className="text-sage text-sm pl-3 flex items-center gap-3">
            <span className="dotdot">
              {pouring.map(name).join(" and ")} {pouring.length > 1 ? "are" : "is"} pouring
            </span>
            <button className="underline" onClick={() => (stop.current = true)}>
              Stop after this
            </button>
          </p>
        )}
        {byob && (
          <ByobCard
            key={`${byob.agent}:${msgs.slice(lastAsk(msgs) + 1).filter((m) => m.author === byob.agent).length}`}
            b={byob}
            name={name(byob.agent)}
            viaApp={(() => {
              const prov = state.agents.find((a) => a.id === byob.agent)?.provider ?? "";
              return state.connectorSeen?.[prov] ? (state.providers.find((p) => p.id === prov)?.name ?? null) : null;
            })()}
            submit={(content) => step({ action: "manual", agent: byob.agent, content })}
            skip={() => step({ action: "skip", agent: byob.agent })}
          />
        )}
        {owed && tid && (
          <div className="flex items-center gap-3 text-sm text-sage pl-3">
            This round isn&apos;t finished.
            <button className="btn btn-sm" onClick={() => run(tid)}>
              Finish the round
            </button>
          </div>
        )}
        {err && <p className="text-bad text-sm whitespace-pre-wrap">{err}</p>}
      </div>

      <div className="composer">
        {below && (
          <button className="chip" onClick={jump}>
            {below === "byob" && byob ? `${name(byob.agent)} is BYOB` : `${name(below)} poured`} ↓
          </button>
        )}
        {label && (
          <div className="paper p-3 mb-2 flex gap-3 items-center" role="dialog" aria-label={`${label.name} tasting notes`}>
            <Bottle kind={label.id} className="h-16 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="h-sign text-2xl">{label.name}</div>
              <p className="text-sm italic leading-snug">{label.notes}</p>
              <p className="text-xs mt-1 opacity-70">
                {label.role}. Bottled by {state.providers.find((p) => p.id === label.provider)?.name}
                {label.pour.model ? `, ${short(label.pour.model)}` : ""}.
              </p>
            </div>
            <button className="self-start text-2xl leading-none px-1" onClick={() => setLabel(null)} aria-label="Close">
              ×
            </button>
          </div>
        )}
        <div className="shelf" role="group" aria-label="Who's drinking">
          {state.agents.map((a) => {
            const ok = canPour(a);
            return (
              <button
                key={a.id}
                className={`bottle ${ok ? "" : "locked"}`}
                aria-pressed={ok && picked.includes(a.id)}
                aria-label={`${a.name}, ${a.role}${ok ? "" : ", not stocked"}`}
                onClick={() => tapBottle(a)}
              >
                <Bottle kind={a.id} />
                <span className="name">{a.name}</span>
                {a.pour.kind === "byob" && <span className="tag">BYOB</span>}
                {a.pour.well && <span className="tag">WELL</span>}
                {!ok && (
                  <span className="absolute top-5 text-chalk">
                    <Icon name="lock" className="w-4 h-4" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex gap-1.5 mt-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              className="seg"
              aria-pressed={mode === m.id}
              onClick={() => (m.id === "bartender" && !state.house ? say("The Bartender needs one AI stocked with a key.") : setMode(m.id))}
            >
              {m.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-sage mt-1 mb-2">{MODES.find((m) => m.id === mode)?.hint}</p>
        <div className="flex gap-2 items-stretch">
          <textarea
            className="field flex-1 resize-none"
            rows={2}
            value={text}
            placeholder="Ask the bar…"
            aria-label="Ask the bar"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends on a keyboard; on a phone it stays a new line.
              if (e.key === "Enter" && !e.shiftKey && !window.matchMedia("(pointer: coarse)").matches) {
                e.preventDefault();
                send();
              }
            }}
          />
          <button className="btn btn-amber px-5" onClick={send} disabled={running}>
            Pour
          </button>
        </div>
      </div>
    </main>
  );
}

function Line({ m, name, copied, retry, go }: { m: Msg; name: string; copied: () => void; retry: () => void; go: Go }) {
  const pour = m.meta?.pour;
  if (m.author === "you") return <div className="msg-you">{m.content}</div>;
  if (pour === "skip")
    return (
      <p className="text-sage text-sm italic pl-3">
        {name}: {m.content}
      </p>
    );
  const copy = (
    <button className="text-sage p-1" aria-label={`Copy ${name}'s answer`} onClick={async () => (await copyText(m.content)) && copied()}>
      <Icon name="copy" className="w-4 h-4" />
    </button>
  );
  if (m.author === "bartender" && pour !== "error")
    return (
      <div className="paper p-4">
        <div className="flex items-center gap-3 mb-2">
          <Bartender className="w-11 h-11 shrink-0 rounded-full bg-[#1c3328]" />
          <div className="flex-1">
            <div className="h-sign text-2xl">The Bartender</div>
            <div className="text-xs opacity-70">{pourLabel(m)}</div>
          </div>
          <span className="text-[#6b5a3c]">{copy}</span>
        </div>
        <Md>{m.content}</Md>
      </div>
    );
  return (
    <div className="msg-agent" style={{ "--tint": pour === "error" ? "var(--bad)" : TINT[m.author] } as CSSProperties}>
      <div className="flex items-center gap-2 mb-1">
        {m.author === "bartender" ? <Bartender className="w-6 h-6" /> : <Bottle kind={m.author} className="h-7 w-auto shrink-0" />}
        <span className="h-sign text-xl">{name}</span>
        <span className={`text-xs flex-1 min-w-0 truncate ${pour === "error" ? "text-bad" : "text-sage"}`}>{pourLabel(m)}</span>
        {pour !== "error" && copy}
      </div>
      {pour === "error" ? (
        <>
          <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{m.content}</p>
          <div className="flex gap-2 mt-2">
            <button className="btn btn-sm" onClick={retry}>
              Try again
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => go("backbar")}>
              Check the Back Bar
            </button>
          </div>
        </>
      ) : (
        <Md>{m.content}</Md>
      )}
    </div>
  );
}

function ByobCard({ b, name, viaApp, submit, skip }: { b: Byob; name: string; viaApp: string | null; submit: (text: string) => void; skip: () => void }) {
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(false);
  const [hint, setHint] = useState("");
  const copy = () =>
    copyText(b.order).then((ok) => {
      setCopied(ok);
      setShow(!ok);
    });
  return (
    <div id="byob" className="paper p-4 space-y-3">
      <div className="flex items-center gap-3">
        <Bottle kind={b.agent} className="h-12 w-auto shrink-0" />
        <div>
          <div className="h-sign text-2xl">{name} is BYOB</div>
          <p className="text-sm opacity-75">
            Carry the order to {b.appName}, then bring the answer back.
          </p>
        </div>
      </div>
      <ol className="list-decimal pl-5 space-y-2 text-sm">
        <li>
          {/* One tap: the order goes on the clipboard and the AI's own app opens. */}
          <a className="btn btn-amber btn-sm" href={b.ask ?? b.app} target="_blank" rel="noopener noreferrer" onClick={() => void copy()}>
            <Icon name="copy" className="w-4 h-4" />
            {b.ask ? `Open ${b.appName} with the order typed in` : copied ? `Copied. Open ${b.appName} again` : `Copy the order and open ${b.appName}`}
          </a>{" "}
          <button className="underline text-xs opacity-75" onClick={() => void copy()}>
            Just copy
          </button>
          {show && <textarea readOnly className="field mt-2 h-28 text-xs" value={b.order} onFocus={(e) => e.target.select()} aria-label="The order" />}
        </li>
        <li>{b.ask ? "Press send there. The order is on your clipboard too, in case it didn't fill in." : "Paste it in there and send."}</li>
        <li>Copy the answer, come back, and tap Paste and pour.</li>
      </ol>
      {viaApp && (
        <p className="text-sm opacity-75">
          Or skip the carrying: in the {viaApp} app, say &ldquo;check the bar&rdquo;. The answer lands here by itself.
        </p>
      )}
      <textarea className="field" rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={`${name}'s answer`} aria-label={`${name}'s answer`} />
      {hint && (
        <p className="text-sm text-bad" role="alert">
          {hint}
        </p>
      )}
      <div className="flex gap-2">
        <button
          className="btn btn-amber flex-1"
          onClick={async () => {
            // One tap: pour what's typed, or take the answer straight off the clipboard.
            const text = answer.trim() || (await readClip());
            if (!text) return setHint(`Copy ${name}'s answer first, then tap this.`);
            if (text === b.order.trim()) return setHint(`That's still the order. Copy ${name}'s answer in ${b.appName}, then tap this.`);
            setHint("");
            submit(text);
          }}
        >
          {answer.trim() ? "Pour it in" : "Paste and pour"}
        </button>
        <button className="btn" onClick={skip}>
          Skip
        </button>
      </div>
    </div>
  );
}
