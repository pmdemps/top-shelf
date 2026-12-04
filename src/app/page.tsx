"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Bubbles } from "./art";
import { BackBar } from "./backbar";
import { Bar } from "./bar";
import { YourRound } from "./needs";
import { Cellar, Empties, LastCall, TabRoom } from "./rooms";
import { api, type BarState, type Seed } from "./ui";

// The menu is a row of taps. Each handle is a different material.
const TAPS = [
  { id: "bar", small: "the", big: ["Bar"], tap: "linear-gradient(#80522e,#4a2e1b)", ink: "#f5e8d0" },
  { id: "round", big: ["Your", "Round"], tap: "linear-gradient(#f0c35a,#b07c1c)", ink: "#2a1503" },
  { id: "empties", small: "the", big: ["Empties"], tap: "linear-gradient(#d3e4dc,#8fa9a0)", ink: "#17251f" },
  { id: "tab", small: "the", big: ["Tab"], tap: "linear-gradient(#f8f0dc,#d7cbad)", ink: "#2a1d12" },
  { id: "cellar", small: "the", big: ["Cellar"], tap: "linear-gradient(#8e887f,#55504a)", ink: "#f5efe2" },
  { id: "lastcall", big: ["Last", "Call"], tap: "linear-gradient(#c8402f,#7c1f1a)", ink: "#fdeedd" },
  { id: "backbar", big: ["Back", "Bar"], tap: "linear-gradient(#3f7a5c,#1f4433)", ink: "#f3dc9c" },
];

const onHash = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};

export default function Home() {
  const hash = useSyncExternalStore(onHash, () => window.location.hash.slice(1), () => "");
  const [room, focus] = hash.split(":");
  const here = TAPS.some((t) => t.id === room) ? room : "bar";
  const [state, setState] = useState<BarState | null>(null);
  const [thread, setThread] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0); // bumps when a different conversation is opened, so The Bar starts clean
  const [seed, setSeed] = useState<Seed | null>(null); // a job sent from the Tab to be proved at the Bar
  const [kick, setKick] = useState(false); // the conversation just opened has a round to pour
  const [waiting, setWaiting] = useState(0); // how much is waiting in Your Round
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState("");
  const [party, setParty] = useState(false);
  const taps = useRef({ n: 0, at: 0 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const say = useCallback((text: string) => {
    setToast(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(""), 3200);
  }, []);
  const go = useCallback((to: string, on?: string) => {
    window.location.hash = on ? `${to}:${on}` : to;
    window.scrollTo(0, 0);
  }, []);
  const pick = useCallback((id: string | null) => {
    setThread(id);
    try {
      if (id) localStorage.setItem("ts.thread", id);
      else localStorage.removeItem("ts.thread");
    } catch {}
  }, []);

  // Open a conversation (or a fresh glass when id is null) and head to The Bar.
  const open = useCallback(
    (id: string | null, stay?: boolean, run?: boolean) => {
      pick(id);
      setSeed(null);
      setKick(!!run);
      setEpoch((n) => n + 1);
      if (!stay) go("bar");
    },
    [pick, go],
  );
  const fresh = useCallback(() => open(null), [open]);
  // Send a job from the Tab to the Bar, set up as a proof round.
  const prove = useCallback(
    (job: Seed) => {
      pick(null);
      setSeed(job);
      setKick(false);
      setEpoch((n) => n + 1);
      go("bar");
    },
    [pick, go],
  );
  const bump = useCallback(() => {
    api<{ count: number }>("/api/needs?count=1").then((r) => setWaiting(r.count), () => {});
  }, []);

  useEffect(() => {
    api<BarState>("/api/state")
      .then((s) => {
        setState(s);
        setWaiting(s.needs ?? 0);
        try {
          setThread(localStorage.getItem("ts.thread"));
        } catch {}
        setReady(true);
      })
      .catch((e) => say((e as Error).message));
  }, [say]);

  // Whatever is waiting on the owner can change while they look around, so count again on every move.
  useEffect(() => {
    if (ready) bump();
  }, [here, ready, bump]);

  // Tap the sign five times fast: this round's on the house.
  function signTap() {
    const now = Date.now();
    taps.current = now - taps.current.at < 600 ? { n: taps.current.n + 1, at: now } : { n: 1, at: now };
    if (taps.current.n === 5) {
      taps.current.n = 0;
      setParty(true);
      say("This round's on the house.");
      setTimeout(() => setParty(false), 5200);
    }
  }

  return (
    <div className="flex-1 flex flex-col w-full max-w-2xl mx-auto">
      <header className="beam">
        <button className="sign" onClick={signTap} aria-label="Top Shelf">
          Top Shelf
        </button>
      </header>
      <nav className={`taps ${party ? "happy" : ""}`} aria-label="Rooms">
        {TAPS.map((t) => (
          <button key={t.id} className="tap" aria-current={here === t.id ? "page" : undefined} onClick={() => go(t.id)}>
            <span className="tap-handle" style={{ "--tap": t.tap, "--tap-ink": t.ink, order: 1 } as CSSProperties}>
              {t.small && <small>{t.small}</small>}
              {t.big.map((w) => (
                <b key={w} className={t.big.length > 1 ? "two" : ""}>
                  {w}
                </b>
              ))}
            </span>
            {t.id === "round" && waiting > 0 && (
              <span className="tap-count" aria-label={`${waiting} waiting on you`}>
                {waiting}
              </span>
            )}
            <span className="tap-stream" />
          </button>
        ))}
      </nav>
      {storageNote(state)}
      {/* The Bar stays mounted so a round keeps pouring while you look around. */}
      {state && ready && (
        <div className={here === "bar" ? "contents" : "hidden"}>
          <Bar key={epoch} state={state} active={here === "bar"} initial={thread} seed={seed} kick={kick} remember={pick} fresh={fresh} go={go} say={say} bump={bump} />
        </div>
      )}
      {here === "empties" && <Empties current={thread} open={open} gone={(id) => id === thread && open(null, true)} />}
      {state && here === "round" && <YourRound state={state} go={go} open={open} say={say} counted={setWaiting} />}
      {state && here === "tab" && <TabRoom state={state} go={go} prove={prove} />}
      {here === "cellar" && <Cellar />}
      {here === "lastcall" && <LastCall house={!!state?.house} say={say} />}
      {state && here === "backbar" && <BackBar state={state} apply={setState} focus={focus} say={say} go={go} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {party && <Bubbles />}
    </div>
  );
}

function storageNote(state: BarState | null) {
  if (state?.storage !== "memory") return null;
  return <p className="text-center text-xs text-sage pb-3">Memory mode: nothing here is saved.</p>;
}
