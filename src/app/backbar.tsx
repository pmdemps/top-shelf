"use client";
// The Back Bar: "Who's drinking?" Walks through each AI and how it pours.
import { useEffect, useState } from "react";
import { Bottle } from "./art";
import { ago, api, copyText, readClip, short, type BarState, type Go, type ProviderInfo } from "./ui";

type Result = Record<string, unknown> | null;
type Send = (body: Record<string, unknown>, keepError?: boolean) => Promise<Result>;
type Auth = { url: string; manual: boolean };
const USAGE_URL = "https://chatgpt.com/settings/usage";
const SIGNING_IN = "ts.signin";
const remember = (on: boolean) => {
  try {
    if (on) localStorage.setItem(SIGNING_IN, String(Date.now()));
    else localStorage.removeItem(SIGNING_IN);
  } catch {}
};
const CARD_URL = "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%3Fmodal%3Dadd-credit-card";

function status(p: ProviderInfo, s: BarState): [string, string] {
  if (p.mode === "key") return p.ok === false ? ["Can't pour yet", "bad"] : [`Top shelf, ${short(p.model)}`, "good"];
  if (p.mode === "account") return p.ok === false ? ["Can't pour yet", "bad"] : [`ChatGPT plan, ${short(p.model)}`, "good"];
  if (p.mode === "byob") return ["BYOB", "warn"];
  if (p.mode === "well") return s.wellNow ? [`Well pour, ${short(s.wellNow.model)}`, "warn"] : ["Well is dry", "bad"];
  if (p.mode === "off") return ["Left out", ""];
  return s.gateway ? ["House account", "good"] : ["Not stocked", ""];
}

export function BackBar({ state, apply, focus, say, go }: { state: BarState; apply: (s: BarState) => void; focus?: string; say: (s: string) => void; go: Go }) {
  const [open, setOpen] = useState<string | null>(focus ?? state.providers.find((p) => p.mode === "auto")?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [welcome, setWelcome] = useState(false);

  useEffect(() => {
    if (focus) document.getElementById(`bb-${focus}`)?.scrollIntoView({ block: "center" });
  }, [focus]);

  const send: Send = async (body, keepError) => {
    setBusy(true);
    if (!keepError) setErr("");
    try {
      const r = await api<{ result: Result; state: BarState }>("/api/backbar", body);
      apply(r.state);
      return r.result;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  // After one AI is settled, open the next one that hasn't been.
  const next = (after: string) => {
    const rest = state.providers.slice(state.providers.findIndex((p) => p.id === after) + 1);
    setOpen(rest.find((p) => p.mode === "auto")?.id ?? null);
  };
  const keyed = state.providers.filter((p) => (p.mode === "key" || p.mode === "account") && p.ok !== false);

  return (
    <main className="room pad">
      <h1 className="h-sign text-4xl">Who&apos;s drinking?</h1>
      <p className="text-sage text-sm mt-1">Stock each AI you want at the bar. Skip any you don&apos;t have.</p>
      <div className="mt-4 space-y-3">
        {state.providers.map((p) => (
          <Card
            key={p.id}
            p={p}
            state={state}
            open={open === p.id}
            err={open === p.id ? err : ""}
            toggle={() => {
              setErr("");
              setOpen(open === p.id ? null : p.id);
            }}
            send={send}
            busy={busy}
            next={() => next(p.id)}
            say={say}
            welcome={() => setWelcome(true)}
          />
        ))}
      </div>

      <h2 className="h-sign text-2xl mt-8">Behind the counter</h2>
      <section className="rounded-xl border border-line bg-wall p-3.5 mt-3 space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold flex-1">The well</h3>
          <span className={`pill ${state.wellNow ? "good" : ""}`}>{state.wellNow ? short(state.wellNow.model) : "Dry"}</span>
        </div>
        <p className="text-sm text-sage">Who covers for any bottle set to a well pour. Each reply still says which AI answered.</p>
        <select className="field" aria-label="Who pours the well" value={state.well ?? ""} onChange={(e) => send({ action: "well", provider: e.target.value })}>
          <option value="">Cheapest one stocked</option>
          {keyed.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </section>
      <BarbackPanel state={state} send={send} busy={busy} say={say} />
      <section className="rounded-xl border border-line bg-wall p-3.5 mt-3 space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold flex-1">House account</h3>
          <span className={`pill ${state.gateway ? "good" : ""}`}>{state.gateway ? "On" : "Off"}</span>
        </div>
        <p className="text-sm text-sage">
          One card on file at Vercel covers every AI you haven&apos;t stocked, at its real model. Vercel bills as you go, so set a spending cap there.
        </p>
        {state.gateway ? (
          <button className="btn btn-sm" disabled={busy} onClick={() => send({ action: "gateway", on: false })}>
            Turn it off
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-sm" href={CARD_URL} target="_blank" rel="noopener noreferrer">
              Add a card at Vercel
            </a>
            <button className="btn btn-sm" disabled={busy} onClick={() => send({ action: "gateway", on: true })}>
              I added one. Turn it on
            </button>
          </div>
        )}
        {!open && err && <p className="text-bad text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{err}</p>}
      </section>
      <button className="btn btn-amber w-full mt-6" onClick={() => go("bar")}>
        Open the bar
      </button>
      <button className="block mx-auto mt-5 text-sm underline text-sage" onClick={() => fetch("/api/login", { method: "DELETE" }).then(() => window.location.assign("/login"))}>
        Lock the door (sign out)
      </button>
      {state.source && (
        <a className="block text-center mt-3 text-xs underline text-sage" href={state.source} target="_blank" rel="noopener noreferrer">
          Top Shelf is open source
        </a>
      )}
      {welcome && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-labelledby="plan-title">
          <div className="paper p-5 max-w-xs text-center space-y-3">
            <h2 id="plan-title" className="h-sign text-3xl">
              You&rsquo;re using your ChatGPT plan
            </h2>
            <p className="text-sm">Eligible usage in this app uses your ChatGPT plan.</p>
            <button className="btn btn-amber w-full" onClick={() => setWelcome(false)}>
              Got it
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

type CardProps = { p: ProviderInfo; state: BarState; open: boolean; err: string; toggle: () => void; send: Send; busy: boolean; next: () => void; say: (s: string) => void; welcome: () => void };

function Card({ p, state, open, err, toggle, send, busy, next, say, welcome }: CardProps) {
  const [step, setStep] = useState<"ask" | "yes" | "no" | "key" | "signin" | null>(null);
  const [key, setKey] = useState("");
  const [test, setTest] = useState("");
  const [auth, setAuth] = useState<Auth | null>(null);
  const [pasted, setPasted] = useState("");
  const [finishing, setFinishing] = useState(false);
  // OpenAI offers plan sign-in to open-source and locally hosted apps.
  const canSignIn = p.id === "chatgpt" && (!!state.source || /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname));
  const [label, tone] = status(p, state);
  const names = p.agents.join(" and ");
  const view = step ?? (p.mode === "auto" ? "ask" : "set");
  const back = (to: "ask" | "yes") => (
    <button className="text-sm underline text-sage" onClick={() => setStep(to)}>
      Back
    </button>
  );

  const keyChoice = p.keyUrl && (
    <button className="choice" onClick={() => setStep("key")}>
      <b>{p.free ? "Free API key" : "API key"}</b>
      <span>{p.keyNote}</span>
    </button>
  );

  async function mode(m: string, done: string) {
    if (!(await send({ action: "mode", provider: p.id, mode: m }))) return;
    say(done);
    setStep(null);
    next();
  }
  async function stock(k = key) {
    const r = await send({ action: "key", provider: p.id, key: k });
    if (!r) return;
    setKey("");
    setStep(null);
    if (r.ok) {
      say(`${p.name} is pouring ${short(String(r.model))}.`);
      next();
    }
  }
  async function signIn(fresh = false, keepError = false) {
    const r = await send({ action: "signin", fresh }, keepError);
    if (!r) return;
    setAuth(r as unknown as Auth);
    setPasted("");
    setStep("signin");
    remember(true);
  }
  // Leaving to sign in can make the phone reload this page. Coming back within ten minutes reopens the same attempt.
  useEffect(() => {
    if (p.id !== "chatgpt" || !canSignIn || p.mode === "account" || p.mode === "key") return;
    let at = 0;
    try {
      at = Number(localStorage.getItem(SIGNING_IN) ?? 0);
    } catch {}
    if (Date.now() - at > 10 * 60_000) return;
    const t = setTimeout(() => {
      if (!open) toggle();
      void signIn(false, true);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Hosted hub: this browser asks OpenAI for the sign-in itself, on the device that started it, then hands
  // the hub the result. If it can't reach OpenAI at all, the hub makes the request instead.
  async function viaBrowser(address: string): Promise<Result> {
    const ask = await send({ action: "signin_prepare", url: address });
    if (!ask) return null;
    let res: Response;
    try {
      res = await fetch(String(ask.url), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(ask.fields as Record<string, string>),
        referrerPolicy: "no-referrer",
        signal: "timeout" in AbortSignal ? AbortSignal.timeout(30_000) : undefined,
      });
    } catch {
      return send({ action: "signin_finish", url: address });
    }
    const text = await res.text().catch(() => "");
    let token: unknown = null;
    try {
      token = JSON.parse(text);
    } catch {}
    return res.ok && token ? send({ action: "signin_complete", token }) : send({ action: "signin_refused", status: res.status, body: text.slice(0, 600) });
  }
  async function finishSignIn(address = pasted) {
    setFinishing(true);
    try {
      const r = auth?.manual ? await viaBrowser(address) : await send({ action: "signin_finish", url: address });
      // Each try works once. After a miss, line up a fresh one so Continue with ChatGPT is live again.
      if (!r) return void (await signIn(false, true));
      remember(false);
      setPasted("");
      setAuth(null);
      setStep(null);
      if (r.welcome) welcome();
      if (r.ok) {
        say(`ChatGPT is pouring ${short(String(r.model))} on your plan.`);
        next();
      }
    } finally {
      setFinishing(false);
    }
  }
  async function signOut() {
    const r = await send({ action: "signout" });
    if (r) say(r.confirmed ? "Signed out of ChatGPT." : "Signed out here. ChatGPT didn't confirm it, so also disconnect Top Shelf in ChatGPT's settings.");
  }
  async function tryIt() {
    setTest("");
    const r = await send({ action: "test", provider: p.id });
    if (r) setTest(r.ok ? `It poured: ${r.text}` : String(r.error));
  }

  return (
    <section id={`bb-${p.id}`} className="rounded-xl border border-line bg-wall overflow-hidden">
      <button className="w-full flex items-center gap-3 p-3 text-left" aria-expanded={open} onClick={toggle}>
        <span className="flex shrink-0">
          {p.agents.map((a) => (
            <Bottle key={a} kind={a.toLowerCase()} className="h-11 w-auto -mr-1" />
          ))}
        </span>
        <span className="flex-1 min-w-0">
          <span className="h-sign text-2xl block">{p.name}</span>
          <span className="text-xs text-sage block truncate">pours {names}</span>
        </span>
        <span className={`pill ${tone} max-w-[45%] truncate`}>{label}</span>
      </button>
      {open && (
        <div className="px-3 pb-3.5 pt-3 space-y-2.5 border-t border-line">
          {view === "ask" && (
            <>
              <p className="font-semibold">Do you have {p.name}?</p>
              <div className="flex gap-2">
                <button className="btn btn-amber flex-1" onClick={() => setStep("yes")}>
                  Yes
                </button>
                <button className="btn flex-1" onClick={() => setStep("no")}>
                  No
                </button>
              </div>
            </>
          )}
          {view === "yes" && (
            <>
              <p className="font-semibold">How should {names} pour?</p>
              {canSignIn && (
                <button className="choice" disabled={busy} onClick={() => signIn()}>
                  <b>Use my ChatGPT plan</b>
                  <span>Sign in with ChatGPT. Runs on the Plus or Pro plan you already pay for, with no API key.</span>
                </button>
              )}
              {p.free && keyChoice}
              <button className="choice" disabled={busy} onClick={() => mode("byob", `${names}: BYOB.`)}>
                <b>BYOB</b>
                <span>Free with the {p.name} app you already use. You carry the question over and paste the answer back.</span>
              </button>
              {!p.free && keyChoice}
              {p.block && !canSignIn && (
                <p className="text-xs text-sage">
                  {p.block}{" "}
                  {p.formUrl && (
                    <a className="underline" href={p.formUrl} target="_blank" rel="noopener noreferrer">
                      Ask {p.maker} to approve this app.
                    </a>
                  )}
                </p>
              )}
              {p.id === "muse" && <Brief seen={state.museSeen} say={say} />}
              {APP_STEPS[p.id] && <AppHookup p={p} seen={state.connectorSeen?.[p.id] ?? null} say={say} />}
              {back("ask")}
            </>
          )}
          {view === "signin" && auth && (
            <>
              <ol className="list-decimal pl-5 space-y-2 text-sm">
                <li>
                  <a className="btn btn-amber btn-sm" href={auth.url} target="_blank" rel="noopener noreferrer">
                    Continue with ChatGPT
                  </a>
                </li>
                <li>Sign in. When ChatGPT asks, choose to use your ChatGPT plan here. That needs Plus or Pro.</li>
                {auth.manual ? (
                  <li>
                    Your browser then stops on a page that won&apos;t load. That&apos;s the finish line. Copy that page&apos;s address (it starts with http://127.0.0.1) and come
                    straight back to this tab. <b>Be quick:</b> the address only works for a short time.
                  </li>
                ) : (
                  <li>You land back in Top Shelf, signed in.</li>
                )}
              </ol>
              {auth.manual && (
                <>
                  <textarea
                    className="field [overflow-wrap:anywhere]"
                    rows={3}
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                    placeholder="Paste the address here"
                    aria-label="Address of the page that wouldn't load"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                  <div className="flex gap-2 items-center">
                    <button
                      className="btn btn-amber flex-1"
                      disabled={busy || finishing}
                      onClick={async () => {
                        // One tap: take the address off the clipboard and finish. Falls back to the box above.
                        const clip = /(code|error)=/.test(pasted) ? pasted : await readClip();
                        setPasted(clip);
                        if (/(code|error)=/.test(clip)) void finishSignIn(clip);
                        else say("Copy the address of the page that wouldn't load first.");
                      }}
                    >
                      {busy || finishing ? "Finishing" : /(code|error)=/.test(pasted) ? "Finish sign-in" : "Paste and finish"}
                    </button>
                  </div>
                </>
              )}
              <p className="text-xs text-sage">
                Your ChatGPT password never passes through this app, and the sign-in is stored encrypted.{" "}
                <button className="underline" disabled={busy} onClick={() => signIn(true)}>
                  Start over from scratch
                </button>
              </p>
              <button
                className="text-sm underline text-sage"
                onClick={() => {
                  remember(false);
                  setStep("yes");
                }}
              >
                Back
              </button>
            </>
          )}
          {view === "key" && (
            <>
              <ol className="list-decimal pl-5 space-y-2 text-sm">
                <li>
                  <a className="btn btn-sm" href={p.keyUrl} target="_blank" rel="noopener noreferrer">
                    Get a key from {p.maker}
                  </a>
                </li>
                <li>Create a key there and copy it.</li>
                <li>Come back and tap the button below. It takes the key straight off your clipboard.</li>
              </ol>
              <input
                className="field font-mono"
                type="password"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Paste the key"
                aria-label={`${p.name} API key`}
              />
              <p className="text-xs text-sage">Stored encrypted. It&apos;s only ever sent to {p.maker}.</p>
              <div className="flex gap-2 items-center">
                <button
                  className="btn btn-amber flex-1"
                  disabled={busy}
                  onClick={async () => {
                    // One tap: use what's typed, or take the key off the clipboard.
                    const k = key.trim().length >= 12 ? key.trim() : await readClip();
                    if (k.length < 12 || /\s/.test(k)) return say("Copy the key first, then tap this.");
                    setKey(k);
                    void stock(k);
                  }}
                >
                  {busy ? "Checking the key" : key.trim().length >= 12 ? "Stock it" : "Paste and stock it"}
                </button>
                {back("yes")}
              </div>
            </>
          )}
          {view === "no" && (
            <>
              <p className="font-semibold">Want a stand-in for {names}?</p>
              <button className="choice" disabled={busy} onClick={() => mode("well", `${names}: well pour.`)}>
                <b>Well pour</b>
                <span>
                  Another stocked AI covers, and every reply says so.{" "}
                  {state.wellNow ? `Right now that's ${short(state.wellNow.model)}.` : "Stock one with a key first, or this stays dry."}
                </span>
              </button>
              <button className="choice" disabled={busy} onClick={() => mode("off", `${names}: left out.`)}>
                <b>Leave {p.agents.length > 1 ? "them" : "it"} out</b>
                <span>{names} won&apos;t pour.</span>
              </button>
              {back("ask")}
            </>
          )}
          {view === "set" && (
            <>
              {(p.mode === "key" || p.mode === "account") && p.ok === false && <p className="text-bad text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{p.error}</p>}
              {(p.mode === "key" || p.mode === "account") && p.models.length > 0 && (
                <label className="block text-sm">
                  Model
                  <select className="field mt-1" value={p.model ?? ""} onChange={(e) => send({ action: "model", provider: p.id, model: e.target.value })}>
                    {p.models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
              )}
              {p.mode === "key" && (
                <p className="text-xs text-sage">
                  Key ending in {p.hint}. {p.keyNote}
                </p>
              )}
              {p.mode === "account" && (
                <p className="text-sm">
                  <b>Using ChatGPT plan</b>
                  {p.email ? `, signed in as ${p.email}` : ""}.{" "}
                  <a className="underline" href={USAGE_URL} target="_blank" rel="noopener noreferrer">
                    Manage usage
                  </a>
                </p>
              )}
              {p.mode === "byob" && <p className="text-sm text-sage">When it&apos;s their turn, you get an order to carry over to the {p.name} app.</p>}
              {p.mode === "well" && <p className="text-sm text-sage">{names} keep their own jobs. The well does the answering.</p>}
              {p.id === "muse" && <Brief seen={state.museSeen} say={say} />}
              {APP_STEPS[p.id] && <AppHookup p={p} seen={state.connectorSeen?.[p.id] ?? null} say={say} />}
              {test && <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{test}</p>}
              <div className="flex flex-wrap gap-2">
                {p.mode === "account" && p.ok === false && (
                  <button className="btn btn-sm btn-amber" disabled={busy} onClick={() => signIn()}>
                    Sign in again
                  </button>
                )}
                {(p.mode === "key" || p.mode === "account" || p.mode === "well") && (
                  <button className="btn btn-sm" disabled={busy} onClick={tryIt}>
                    {busy ? "Pouring" : "Test pour"}
                  </button>
                )}
                <button className="btn btn-sm" onClick={() => setStep("ask")}>
                  Change
                </button>
                {p.hint && p.mode !== "key" && (
                  <button className="btn btn-sm" disabled={busy} onClick={() => send({ action: "mode", provider: p.id, mode: "key" })}>
                    Use the saved key
                  </button>
                )}
                {p.hint && (
                  <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => send({ action: "forget", provider: p.id })}>
                    Forget the key
                  </button>
                )}
                {p.account && p.mode !== "account" && (
                  <button className="btn btn-sm" disabled={busy} onClick={() => send({ action: "mode", provider: p.id, mode: "account" })}>
                    Use the ChatGPT sign-in
                  </button>
                )}
                {p.account && (
                  <button className="btn btn-sm btn-ghost" disabled={busy} onClick={signOut}>
                    Sign out of ChatGPT
                  </button>
                )}
              </div>
            </>
          )}
          {err && (
            <p role="alert" className="text-bad text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
              {err}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// An AI app can't be called, but it can call the hub: this is what it needs.
type Hookup = { url: string; token: string | null };
// Which AI apps can add a connector of their own, and how each one takes it:
// headers = an address plus request headers, address = one address with the key inside it, ask = you ask the AI in a chat.
const APP_STEPS: Record<string, "headers" | "address" | "ask"> = { claude: "headers", grok: "address", muse: "ask" };

// How to add the hub to an AI's own app as a custom connector, with the values to paste.
function AppHookup({ p, seen, say }: { p: ProviderInfo; seen: string | null; say: (s: string) => void }) {
  const [h, setH] = useState<Hookup | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api<{ result: Hookup }>("/api/backbar", { action: "connector", provider: p.id }).then((r) => setH(r.result), () => {});
  }, [p.id]);
  const copy = async (text: string, done: string) => say((await copyText(text)) ? done : "Couldn't copy that.");
  const how = APP_STEPS[p.id];
  const names = p.agents.join(" and ");
  // One address with the key inside it, for apps whose connector form takes nothing else.
  const address = h?.token ? `${h.url}/${h.token}` : "";
  // The key stays out of the chat: Muse asks for it in a box of its own once the connector exists.
  const message = h
    ? `Create a custom connector called Top Shelf. Its MCP server is at ${h.url} and it takes an API key, sent as a bearer token. Ask me for the key. When I say "check the bar", call open_orders, then for each order call get_order, write the reply it asks for, and call pour.`
    : "";
  const keyButton = (
    <button className="btn btn-sm" disabled={!h?.token} onClick={() => h?.token && copy(h.token, "Key copied.")}>
      Copy key
    </button>
  );
  return (
    <div className="rounded-lg border border-line p-3 text-sm space-y-2">
      <p className="font-semibold">Pour from the {p.name} app</p>
      <p className="text-sage">
        The {p.name} app reaches into the hub and answers for {names} on your own {p.name} account. Nothing to carry across, and the hub never holds a {p.name} sign-in.
      </p>
      {!open ? (
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          Show me how
        </button>
      ) : (
        <>
          {how === "headers" && (
            <ol className="list-decimal pl-5 space-y-2">
              <li>In {p.name}, open Plugins (or Customize, then Connectors), choose Add, then Add custom connector.</li>
              <li>
                Name it Top Shelf and paste this address.{" "}
                <button className="btn btn-sm" disabled={!h} onClick={() => h && copy(h.url, "Address copied.")}>
                  Copy address
                </button>
              </li>
              <li>
                Choose &ldquo;No sign-in&rdquo;. Add a request header, pick <b>authorization</b> from the list, and paste this as its value.{" "}
                <button className="btn btn-sm" disabled={!h?.token} onClick={() => h?.token && copy(`Bearer ${h.token}`, "Value copied.")}>
                  Copy value
                </button>
              </li>
              <li>In any {p.name} chat, turn the connector on and say &ldquo;check the bar&rdquo;.</li>
            </ol>
          )}
          {how === "address" && (
            <ol className="list-decimal pl-5 space-y-2">
              <li>In {p.name}, open Connectors, choose New Connector, then Custom. This needs a {p.name} plan that includes custom connectors.</li>
              <li>
                Name it Top Shelf and paste this address. The key is inside it, so treat it like a password.{" "}
                <button className="btn btn-sm" disabled={!address} onClick={() => copy(address, "Address copied.")}>
                  Copy address
                </button>
              </li>
              <li>If {p.name} asks for an API key as well, paste this. {keyButton}</li>
              <li>In a {p.name} chat, say &ldquo;check the bar&rdquo;.</li>
            </ol>
          )}
          {how === "ask" && (
            <ol className="list-decimal pl-5 space-y-2">
              <li>Open {p.name} and start a chat.</li>
              <li>
                Send it this message. It tells {p.name} where the hub is.{" "}
                <button className="btn btn-sm" disabled={!message} onClick={() => copy(message, "Message copied.")}>
                  Copy the message
                </button>
              </li>
              <li>
                When {p.name} asks for an API key, paste this and choose Add. If a Connect button shows up after that, choose it too. Treat the key like a password. {keyButton}
              </li>
              <li>From then on, say &ldquo;check the bar&rdquo; there.</li>
            </ol>
          )}
          <button
            className="text-xs underline text-sage"
            onClick={() => api<{ result: Hookup }>("/api/backbar", { action: "connector_reset", provider: p.id }).then((r) => (setH(r.result), say("New key made. The old one no longer works.")), () => {})}
          >
            Make a new key (the old one stops working)
          </button>
        </>
      )}
      <p className="text-xs text-sage">
        Last poured from the {p.name} app: {seen ? ago(seen) : "never"}.
      </p>
    </div>
  );
}

function Brief({ seen, say }: { seen: string | null; say: (s: string) => void }) {
  const [token, setToken] = useState("");
  useEffect(() => {
    api<{ result: { token: string | null } }>("/api/backbar", { action: "muse" }).then((r) => setToken(r.result.token ?? ""), () => {});
  }, []);
  const copy = async (text: string, done: string) => say((await copyText(text)) ? done : "Couldn't copy that.");
  return (
    <div className="rounded-lg border border-line p-3 text-sm space-y-2">
      <p className="font-semibold">Daily brief for Muse</p>
      <p className="text-sage">In Muse, add a custom API connector that calls this address with the token as a bearer header. Then ask it to pull the brief every evening.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-sm" onClick={() => copy(`${window.location.origin}/api/lastcall`, "Address copied.")}>
          Copy address
        </button>
        <button className="btn btn-sm" disabled={!token} onClick={() => copy(token, "Token copied.")}>
          Copy token
        </button>
      </div>
      <p className="text-xs text-sage">
        Last pulled: {seen ? ago(seen) : "never"}.
      </p>
    </div>
  );
}

// The Barback: a program on the owner's own computer that carries BYOB orders to each AI's website.
const WEB_SITES = ["chatgpt", "gemini", "grok", "muse"];
type BarbackHookup = { url: string; token: string | null };

function BarbackPanel({ state, send, busy, say }: { state: BarState; send: Send; busy: boolean; say: (s: string) => void }) {
  const [h, setH] = useState<BarbackHookup | null>(null);
  const [open, setOpen] = useState(false);
  const bb = state.barback;
  useEffect(() => {
    if (open && !h) api<{ result: BarbackHookup }>("/api/backbar", { action: "barback" }).then((r) => setH(r.result), () => {});
  }, [open, h]);
  const copy = async (text: string, done: string) => say((await copyText(text)) ? done : "Couldn't copy that.");
  const setup = h?.token ? `node barback.mjs setup ${h.url} ${h.token}` : "";
  const sites = state.providers.filter((p) => WEB_SITES.includes(p.id));
  return (
    <section className="rounded-xl border border-line bg-wall p-3.5 mt-3 space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex-1">The Barback</h3>
        <span className={`pill ${bb?.online ? "good" : ""}`}>{bb?.online ? "On shift" : "Off shift"}</span>
      </div>
      <p className="text-sm text-sage">
        A small program on your computer that carries BYOB orders to each AI&apos;s website, where you&apos;re already signed in, and brings the answer back. No API keys.
        It drives the website like a person would, so it breaks when a site changes its layout, and some AI companies don&apos;t allow automated use of their chat sites. That risk is on your own account.
      </p>
      <ul className="text-sm space-y-1.5">
        {sites.map((p) => {
          const on = !!bb?.on?.[p.id];
          const site = bb?.sites?.[p.id];
          return (
            <li key={p.id} className="flex items-center gap-2">
              <label className="flex items-center gap-2 flex-1">
                <input type="checkbox" checked={on} disabled={busy} onChange={(e) => send({ action: "barback_toggle", provider: p.id, on: e.target.checked })} />
                <span>
                  {p.name} <span className="text-sage">({p.agents.join(", ")})</span>
                </span>
              </label>
              {on && p.mode !== "byob" && <span className="pill warn">Set it to BYOB</span>}
              {on && p.mode === "byob" && site && <span className={`pill ${site.ok ? "good" : "bad"}`}>{site.ok ? "Signed in" : "Needs you"}</span>}
            </li>
          );
        })}
      </ul>
      {sites.some((p) => bb?.on?.[p.id] && bb?.sites?.[p.id] && !bb.sites[p.id].ok) && (
        <p className="text-sm text-bad">
          {sites
            .filter((p) => bb?.on?.[p.id] && bb?.sites?.[p.id] && !bb.sites[p.id].ok)
            .map((p) => `${p.name}: ${bb!.sites[p.id].note ?? "something went wrong"}`)
            .join(" · ")}
        </p>
      )}
      {!open ? (
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          Set it up on this computer
        </button>
      ) : (
        <>
          <ol className="list-decimal pl-5 space-y-2 text-sm">
            <li>
              You need Node.js and a copy of this code. In a terminal, go to the <b>barback</b> folder and run <code>npm install</code>.
            </li>
            <li>
              Run this once. It saves the hub&apos;s address and the Barback&apos;s key on your computer. Treat it like a password.{" "}
              <button className="btn btn-sm" disabled={!setup} onClick={() => copy(setup, "Command copied.")}>
                Copy command
              </button>
            </li>
            <li>
              Run <code>node barback.mjs login</code>. A browser opens a tab for each AI you ticked. Sign in to each, then close the browser.
            </li>
            <li>
              Run <code>node barback.mjs check</code> to send each site a test question, then <code>node barback.mjs</code> to start the shift. Leave it running.
            </li>
          </ol>
          <button
            className="text-xs underline text-sage"
            onClick={() => api<{ result: BarbackHookup }>("/api/backbar", { action: "barback_reset" }).then((r) => (setH(r.result), say("New key made. Run the setup command again on your computer.")), () => {})}
          >
            Make a new key (the old one stops working)
          </button>
        </>
      )}
      <p className="text-xs text-sage">Last checked in: {bb?.seen ? ago(bb.seen) : "never"}.</p>
    </section>
  );
}
