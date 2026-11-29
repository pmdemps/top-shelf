/* eslint-disable @typescript-eslint/no-explicit-any */
// Sign in with ChatGPT, using OpenAI's open-source flow (developers.openai.com/siwc).
// The owner registers this hub as their own agent, and eligible requests then run on their ChatGPT plan.
// OpenAI offers this to open-source and locally hosted apps, so it only turns on when the code is
// public (SOURCE_URL is set) or the hub is running on the owner's own computer.
import { dropSetting, getSettings, listConnections, lock, saveConnection, setSetting, unlock } from "./db";
import { Oops } from "./http";
import { seal, unseal } from "./vault";

const AUTH = () => (process.env.OPENAI_AUTH_URL ?? "https://auth.openai.com").replace(/\/$/, "");
const API = () => (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const RESOURCE = "https://api.openai.com/v1";
// On a hosted hub nothing listens here. The browser stops on this address and the owner pastes it back.
const DEAD_END = "http://127.0.0.1:8421/auth/callback";
const TERMINAL = /invalid_grant|invalid_refresh_token|token_expired|refresh_token_expired|refresh_token_invalidated|refresh_token_reused/;

type Cred = { client_id: string; access_token: string; refresh_token: string | null; id_token: string | null; expires_at: number; sub: string };
// ready is filled in once the address the browser stopped on has been checked against the attempt.
type Ready = { client_id: string; registering: boolean; scope: string | null };
type Pending = { state: string; nonce: string; verifier: string; redirect: string; client_id: string; from: string; at: number; url?: string; ready?: Ready };
type Saved = { client_id: string; sub: string; email: string | null };

// "Local" means the hub is running on the owner's own computer, never a hosted deployment.
const local = (host: string) => !process.env.VERCEL && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
export const sourceUrl = () => process.env.SOURCE_URL || null;
export const signInOpen = (host: string) => !!sourceUrl() || local(host);

const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString("base64url");
const rand = (bytes = 32) => b64(crypto.getRandomValues(new Uint8Array(bytes)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// An error whose message is already written for the owner to read.
class Plain extends Error {
  friendly = true;
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}
const withRaw = (line: string, raw?: string) => [line, raw].filter(Boolean).join("\n\n");

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw await failed(res);
  return res.json();
}

async function postForm(url: string, fields: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok) {
    const code = typeof body?.error === "string" ? body.error : (body?.error?.code ?? "");
    const said = `${res.status} ${code} ${String(body?.error_description ?? body?.error?.message ?? body?.message ?? (code ? "" : text)).slice(0, 200)}`.trim();
    // Kept for the troubleshooting note: OpenAI's own words, with nothing secret in them.
    throw Object.assign(new Error(said), { status: res.status, body: text.slice(0, 400), ray: res.headers.get("cf-ray") ?? res.headers.get("x-request-id") });
  }
  return body;
}

// The last thing that happened during a sign-in, kept so a failure can be diagnosed. Never holds a code or a token.
const note = (o: Record<string, unknown>) => setSetting("siwc_last", { at: new Date().toISOString(), ...o }).catch(() => {});

// Turn a refusal from the ChatGPT plan route into plain words, keeping OpenAI's own text underneath.
async function failed(res: Response) {
  const text = await res.text().catch(() => "");
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const code = String(body?.error?.code ?? "");
  const raw = `${res.status} ${code} ${String(body?.error?.message ?? body?.detail ?? (code ? "" : text)).slice(0, 300)}`.replace(/\s+/g, " ").trim();
  return new Plain(planWords(code, res.status, raw), res.status);
}

function planWords(code: string, status: number, raw: string) {
  if (code === "subscription_sharing_usage_limit_exceeded") return "Usage limit reached\n\nReview your plan or this app's limit in ChatGPT settings: chatgpt.com/settings/usage";
  if (code === "subscription_sharing_user_not_eligible")
    return withRaw("ChatGPT says plan use isn't available for this account or workspace. It's offered on Plus and Pro. BYOB or an API key still work.", raw);
  if (code === "subscription_sharing_usage_unavailable" || code === "subscription_sharing_user_unavailable" || status === 503)
    return withRaw("ChatGPT couldn't check your plan just now. Try again in a minute.", raw);
  if (code === "subscription_sharing_unsupported_capability") return withRaw("ChatGPT plan use doesn't support that model or request. Pick another model in the Back Bar.", raw);
  if (status === 401) return withRaw("ChatGPT didn't accept the sign-in. If this keeps happening, sign out in the Back Bar and sign back in with ChatGPT.", raw);
  if (status === 403) return withRaw("ChatGPT blocked this request. That's a permission, policy or region check on OpenAI's side.", raw);
  return withRaw("ChatGPT couldn't answer on your plan.", raw);
}

// --- Starting and finishing a sign-in ----------------------------------------

export async function begin(origin: URL, fresh = false) {
  if (!signInOpen(origin.host))
    throw new Oops(403, "Sign in with ChatGPT turns on once this app's code is public, or when it runs on your own computer. That's OpenAI's rule for plan sign-in.");
  const { settings, p: open } = await attempt();
  // An attempt that's still open is handed back as it is. The owner may have left this page to sign in and come
  // back to a reloaded one, and the address they copied only fits the attempt it came from.
  if (!fresh && open?.url && !open.ready && open.from === origin.origin && Date.now() - open.at < 10 * 60_000) return { url: open.url, manual: open.redirect === DEAD_END };
  const saved = fresh ? undefined : (settings.siwc_client as Saved | undefined);
  // OpenAI wants a stable, opaque host ID in the form urn:uuid:<uuidv4>. (Older saves lack the prefix.)
  const saved_host = settings.siwc_host as string | undefined;
  const host = !saved_host ? `urn:uuid:${crypto.randomUUID()}` : saved_host.startsWith("urn:uuid:") ? saved_host : `urn:uuid:${saved_host}`;
  if (host !== saved_host) await setSetting("siwc_host", host);
  const verifier = rand(48);
  const p: Pending = {
    state: rand(),
    nonce: rand(),
    verifier,
    redirect: local(origin.host) ? `http://127.0.0.1:${origin.port || "80"}/auth/callback` : DEAD_END,
    client_id: saved?.client_id ?? "dynamic_agent_client",
    from: origin.origin,
    at: Date.now(),
  };
  const q = new URLSearchParams({
    client_id: p.client_id,
    ext_agent_host_id: host,
    response_type: "code",
    redirect_uri: p.redirect,
    scope: SCOPE,
    resource: RESOURCE,
    state: p.state,
    nonce: p.nonce,
    code_challenge_method: "S256",
    code_challenge: b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  });
  // A first sign-in registers the hub under a name the owner can change. Later ones reuse that registration.
  if (!saved) q.set("agent_name_hint", "Top Shelf");
  else if (saved.email) q.set("login_hint", saved.email);
  p.url = `${AUTH()}/api/accounts/authorize?${q}`;
  await setSetting("siwc_pending", await seal(JSON.stringify(p)));
  return { url: p.url, manual: p.redirect === DEAD_END };
}

// Accepts the whole address the browser stopped on, or just its query string.
function answer(input: string) {
  const s = input.trim();
  const at = s.indexOf("?");
  return new URLSearchParams(at >= 0 ? s.slice(at + 1).split("#")[0] : s.replace(/^[?#]/, ""));
}

// The open sign-in attempt, if there is one and it's under half an hour old.
async function attempt() {
  const settings = await getSettings();
  const sealed = settings.siwc_pending as string | undefined;
  const p = sealed ? (JSON.parse(await unseal(sealed)) as Pending) : null;
  return { settings, p: p && Date.now() - p.at <= 30 * 60_000 ? p : null, had: !!p };
}
const since = (p: Pending) => Math.round((Date.now() - p.at) / 1000);
const USED_UP = "That sign-in attempt is used up. Tap Continue with ChatGPT again, then paste the new address.";

// Finishing, step 1: check the address the browser stopped on against the open attempt, and work out what to
// ask OpenAI for. On a hosted hub the owner's browser then makes that request itself, so the sign-in is
// completed on the device that started it and only the result is handed to the hub. That's the order OpenAI
// gives for remote hosts: complete the sign-in locally, then move the credentials over a secure channel.
export async function prepare(input: string) {
  const { p, had } = await attempt();
  if (!p) {
    await note({ step: "no_attempt", had });
    throw new Oops(400, USED_UP);
  }
  const q = answer(input);
  const seconds = since(p);
  if (q.get("state") !== p.state) {
    await note({ step: "state_mismatch", seconds, has_code: q.has("code"), has_state: q.has("state") });
    throw new Oops(400, "That address is from an earlier try. Tap Continue with ChatGPT again, then paste the new address. It starts with http://127.0.0.1.");
  }
  if (q.get("error")) {
    await note({ step: "callback_error", seconds, error: q.get("error"), detail: (q.get("error_description") ?? "").slice(0, 200) });
    await dropSetting("siwc_pending");
    throw new Oops(400, q.get("error") === "access_denied" ? "The ChatGPT sign-in was declined, so nothing changed." : `ChatGPT stopped the sign-in: ${q.get("error_description") ?? q.get("error")}`);
  }
  const code = q.get("code");
  if (!code) throw new Oops(400, "There's no sign-in code in that address. Copy the whole thing, starting with http://127.0.0.1.");
  const issued = q.get("client_id");
  const registering = p.client_id === "dynamic_agent_client";
  if (registering ? !issued : !!issued && issued !== p.client_id) throw new Oops(400, "ChatGPT answered for a different app registration. Start the sign-in again.");
  const client_id = registering ? issued! : p.client_id;
  // OpenAI: keep the issued client ID even if the exchange fails, and reuse it on the next attempt.
  if (registering) await setSetting("siwc_client", { client_id, sub: "", email: null } satisfies Saved);
  const ready: Ready = { client_id, registering, scope: q.get("scope") };
  await setSetting("siwc_pending", await seal(JSON.stringify({ ...p, ready } satisfies Pending)));
  await note({ step: "address_checked", seconds, registering, offered: ready.scope ? ready.scope.slice(0, 200) : null });
  return {
    url: `${AUTH()}/api/accounts/oauth/token`,
    fields: { grant_type: "authorization_code", client_id, code, code_verifier: p.verifier, redirect_uri: p.redirect, resource: RESOURCE },
  };
}

// Finishing, step 2 when OpenAI says no: note what it said (nothing secret in it) and explain it.
export async function refused(status: number, body: string, where: "browser" | "hub" = "browser"): Promise<never> {
  const { p } = await attempt();
  await dropSetting("siwc_pending"); // a code only works once
  let j: any = null;
  try {
    j = JSON.parse(body);
  } catch {}
  const code = typeof j?.error === "string" ? j.error : (j?.error?.code ?? "");
  const said = `${status} ${code} ${String(j?.error_description ?? j?.error?.message ?? j?.message ?? (code ? "" : body)).slice(0, 200)}`.trim();
  const offered = p?.ready?.scope ?? null;
  await note({ step: "exchange_failed", where, seconds: p ? since(p) : null, registering: p?.ready?.registering ?? null, status, body: body.slice(0, 400), offered: offered ? offered.slice(0, 200) : null });
  const noPlan = offered !== null && !offered.split(/[\s+]+/).includes(PLAN_SCOPE);
  throw new Oops(
    400,
    withRaw(
      code !== "invalid_grant"
        ? "ChatGPT wouldn't finish that sign-in. A fresh try is ready: tap Continue with ChatGPT."
        : noPlan
          ? "ChatGPT signed you in but didn't offer plan use, so it turned the last step down. Plan use needs ChatGPT Plus or Pro, with the plan option left on at ChatGPT's screen."
          : "ChatGPT turned the sign-in code down. A fresh try is ready: tap Continue with ChatGPT and finish within a minute, because the code runs out fast. If it keeps happening, check the account is on Plus or Pro. Plan use needs one of those.",
      said,
    ),
  );
}

// Finishing, step 2 when OpenAI says yes: check who signed in, seal the credentials, and try a real pour.
export async function complete(tok: any, where: "browser" | "hub" = "browser") {
  const { settings, p } = await attempt();
  if (!p?.ready) {
    await note({ step: "no_attempt", had: !!p, during: "complete" });
    throw new Oops(400, USED_UP);
  }
  await dropSetting("siwc_pending"); // a code only works once
  const { client_id, registering } = p.ready;
  const seconds = since(p);
  if (!tok || typeof tok !== "object" || typeof tok.access_token !== "string") throw new Oops(400, "ChatGPT's sign-in reply didn't check out, so it was thrown away. Start again.");
  const who = await identity(tok.id_token, client_id, p.nonce);
  const saved = settings.siwc_client as Saved | undefined;
  if (!registering && saved?.sub && saved.sub !== who.sub) throw new Oops(400, "That's a different ChatGPT account from the one this hub is registered to. Tap \"Start over from scratch\" to switch accounts.");
  if (!String(tok.scope ?? p.ready.scope ?? "").split(/[\s+]+/).includes(PLAN_SCOPE)) {
    await note({ step: "no_plan_scope", where, seconds, scope: String(tok.scope ?? "").slice(0, 200) });
    throw new Oops(400, "You're signed in, but ChatGPT didn't turn on plan use for Top Shelf, so it can't answer here. Plan use needs ChatGPT Plus or Pro, with the plan option left on at ChatGPT's screen. Otherwise pick BYOB or an API key.");
  }

  const cred: Cred = {
    client_id,
    access_token: String(tok.access_token),
    refresh_token: tok.refresh_token ?? null,
    id_token: tok.id_token ?? null,
    expires_at: Date.now() + Number(tok.expires_in ?? 3600) * 1000,
    sub: who.sub,
  };
  await setSetting("siwc_cred", await seal(JSON.stringify(cred)));
  await setSetting("siwc_client", { client_id, sub: who.sub, email: who.email } satisfies Saved);

  // Find the models this account can use, and make sure one of them really answers.
  let models: string[] = [];
  let model: string | null = null;
  let error: string | null = null;
  try {
    models = await listModels(cred.access_token);
    if (!models.length) error = "ChatGPT didn't list any models for this account.";
  } catch (e) {
    error = (e as Error).message;
  }
  for (const m of models.slice(0, 3)) {
    try {
      await stream(cred.access_token, m, "Reply with one word.", "Say: ready");
      model = m;
      error = null;
      break;
    } catch (e) {
      error = (e as Error).message;
      if ((e as Plain).status === 403 || (e as Plain).status === 429) break; // the account, not the model
    }
  }
  await saveConnection({ provider: "chatgpt", mode: "account", secret: null, hint: null, model: model ?? models[0] ?? null, models, meta: { ok: !!model, error, account: true, email: who.email }, updated_at: "" });
  await note({ step: "signed_in", where, seconds, registering, pours: !!model, model, models: models.length, problem: error ? error.slice(0, 300) : null });
  const welcome = settings.siwc_welcomed !== true;
  if (welcome) await setSetting("siwc_welcomed", true);
  return { ok: !!model, model, email: who.email, error, welcome, from: p.from };
}

// Finishing in one go from the hub itself: for a hub on the owner's own computer, and the fallback when the
// owner's browser can't reach OpenAI.
export async function finish(input: string) {
  const { url, fields } = await prepare(input);
  let tok: any;
  try {
    tok = await postForm(url, fields);
  } catch (e) {
    const x = e as { status?: number; body?: string };
    return refused(x.status ?? 0, x.body ?? (e as Error).message, "hub");
  }
  return complete(tok, "hub");
}

const ALGS: Record<string, { key: any; check: any }> = {
  RS256: { key: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, check: { name: "RSASSA-PKCS1-v1_5" } },
  PS256: { key: { name: "RSA-PSS", hash: "SHA-256" }, check: { name: "RSA-PSS", saltLength: 32 } },
  ES256: { key: { name: "ECDSA", namedCurve: "P-256" }, check: { name: "ECDSA", hash: "SHA-256" } },
};
const discovery = () => getJson(`${AUTH()}/.well-known/openid-configuration`);

// Checks OpenAI's signed statement of who signed in: signature, issuer, audience, expiry and nonce.
async function identity(jwt: unknown, audience: string, nonce: string) {
  // Which check failed is noted for troubleshooting. The note names the checks, never the token.
  const fail = async (why: Record<string, unknown>) => {
    await note({ step: "identity_failed", ...why });
    return new Oops(400, "ChatGPT's sign-in reply didn't check out, so it was thrown away. Start again.");
  };
  const [h, body, sig] = String(jwt ?? "").split(".");
  if (!sig) throw await fail({ why: "no signed identity in the reply" });
  let head: any, claims: any, keys: any[], issuer: string;
  try {
    head = JSON.parse(Buffer.from(h, "base64url").toString());
    claims = JSON.parse(Buffer.from(body, "base64url").toString());
    const found = await discovery();
    issuer = String(found.issuer ?? "");
    keys = (await getJson(found.jwks_uri)).keys ?? [];
  } catch (e) {
    throw await fail({ why: "couldn't read the identity or fetch the signing keys", detail: String((e as Error).message).slice(0, 200) });
  }
  const alg = ALGS[head.alg];
  const jwk = keys.find((k) => k.kid === head.kid) ?? (keys.length === 1 ? keys[0] : null);
  if (!alg || !jwk) throw await fail({ why: "unknown signing key or method", alg: String(head.alg).slice(0, 20), key_found: !!jwk });
  let signed = false;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, crv: jwk.crv, x: jwk.x, y: jwk.y }, alg.key, false, ["verify"]);
    signed = await crypto.subtle.verify(alg.check, key, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${h}.${body}`));
  } catch {}
  const checks = {
    signed,
    issuer: claims.iss === issuer && issuer.replace(/\/$/, "") === AUTH(),
    audience: [claims.aud].flat().includes(audience),
    unexpired: Number(claims.exp) * 1000 > Date.now() - 60_000,
    nonce: claims.nonce === nonce,
    subject: !!claims.sub,
  };
  if (Object.values(checks).some((v) => !v)) throw await fail({ why: "a check failed", checks, alg: String(head.alg).slice(0, 20), iss: String(claims.iss ?? "").slice(0, 80) });
  return { sub: String(claims.sub), email: claims.email ? String(claims.email) : null };
}

// For the health check: asks OpenAI's sign-in server two harmless questions with a made-up code, to see
// how it answers from this server and whether it knows the saved registration. Nothing real is sent.
export async function probe(origin?: string) {
  const saved = (await getSettings()).siwc_client as Saved | undefined;
  const out: Record<string, unknown> = { saved_client: saved ? `${saved.client_id.slice(0, 12)}…` : null };
  const ask = async (name: string, client_id: string) => {
    try {
      const res = await fetch(`${AUTH()}/api/accounts/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...(origin ? { origin } : {}) },
        body: new URLSearchParams({ grant_type: "authorization_code", client_id, code: "probe-not-a-real-code", code_verifier: rand(48), redirect_uri: DEAD_END, resource: RESOURCE }),
        signal: AbortSignal.timeout(20_000),
      });
      out[name] = { status: res.status, body: (await res.text()).slice(0, 300), cors: res.headers.get("access-control-allow-origin"), type: res.headers.get("content-type") };
    } catch (e) {
      out[name] = { failed: String(e).slice(0, 200) };
    }
  };
  await ask("made_up_client", "oaiapp_probe_does_not_exist");
  if (saved) await ask("saved_client_answer", saved.client_id);
  return out;
}

// --- Keeping the sign-in alive -------------------------------------------------

async function current(): Promise<Cred | null> {
  const sealed = (await getSettings()).siwc_cred as string | undefined;
  return sealed ? (JSON.parse(await unseal(sealed)) as Cred) : null;
}
const good = (c: Cred | null): c is Cred => !!c && c.expires_at - Date.now() > 120_000;

async function mark(ok: boolean, error: string | null) {
  const c = (await listConnections()).find((x) => x.provider === "chatgpt");
  if (c?.meta?.account) await saveConnection({ ...c, meta: { ...c.meta, ok, error } });
}

async function renew(c: Cred): Promise<Cred> {
  if (!c.refresh_token) throw new Plain("The ChatGPT sign-in ran out. Sign in again in the Back Bar.");
  let tok: any;
  try {
    tok = await postForm(`${AUTH()}/api/accounts/oauth/token`, { grant_type: "refresh_token", client_id: c.client_id, refresh_token: c.refresh_token, resource: RESOURCE });
  } catch (e) {
    if (!TERMINAL.test((e as Error).message)) throw new Plain(withRaw("Couldn't renew the ChatGPT sign-in just now. Try again in a minute.", (e as Error).message));
    // The grant is gone (expired, revoked, or disconnected in ChatGPT's settings). Keep the registration, drop the tokens.
    await dropSetting("siwc_cred");
    await mark(false, "The ChatGPT sign-in ran out. Sign in again.");
    throw new Plain("The ChatGPT sign-in ran out. Sign in again in the Back Bar.");
  }
  const next: Cred = {
    ...c,
    access_token: String(tok.access_token),
    refresh_token: tok.refresh_token ?? c.refresh_token, // it rotates: always keep the newest
    id_token: tok.id_token ?? c.id_token,
    expires_at: Date.now() + Number(tok.expires_in ?? 3600) * 1000,
  };
  await setSetting("siwc_cred", await seal(JSON.stringify(next)));
  return next;
}

// A valid access token. Renewals are done one at a time, because a rotating refresh token must never be used twice.
async function token(rejected?: string): Promise<Cred> {
  const stale = (c: Cred | null) => !good(c) || c.access_token === rejected;
  let c = await current();
  if (!c) throw new Plain("ChatGPT isn't signed in. Sign in again in the Back Bar.");
  if (!stale(c)) return c;
  for (let tries = 0; tries < 50; tries++) {
    if (await lock("siwc", 45_000)) {
      try {
        c = await current(); // another request may have renewed it while this one waited
        if (!c) throw new Plain("ChatGPT isn't signed in. Sign in again in the Back Bar.");
        return stale(c) ? await renew(c) : c;
      } finally {
        await unlock("siwc");
      }
    }
    await sleep(400);
    c = await current();
    if (c && !stale(c)) return c;
  }
  throw new Plain("Couldn't renew the ChatGPT sign-in just now. Try again in a minute.");
}

// --- Asking on the ChatGPT plan --------------------------------------------------

async function listModels(access: string): Promise<string[]> {
  const j = await getJson(`${API()}/models`, { authorization: `Bearer ${access}` });
  return ((j.models ?? []) as any[]).filter((m) => m.visibility === "list" && m.slug).map((m) => String(m.slug));
}

const finalText = (r: any) =>
  ((r?.output ?? []) as any[])
    .flatMap((o) => (o.type === "message" ? (o.content ?? []) : []))
    .filter((c: any) => c.type === "output_text")
    .map((c: any) => c.text ?? "")
    .join("");

// The plan route only takes streamed, unstored requests, and it rejects fields such as max_output_tokens.
async function stream(access: string, model: string, system: string, prompt: string) {
  const res = await fetch(`${API()}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${access}`, "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ model, instructions: system, input: [{ role: "user", content: prompt }], store: false, stream: true }),
    signal: AbortSignal.timeout(240_000),
  });
  if (!res.ok || !res.body) throw await failed(res);
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let done = false;
  const handle = (block: string) => {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("\n");
    if (!data || data === "[DONE]") return;
    let ev: any;
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (ev.type === "response.output_text.delta") text += ev.delta ?? "";
    else if (ev.type === "response.completed") {
      done = true;
      text ||= finalText(ev.response);
    } else if (ev.type === "response.failed" || ev.type === "error") {
      const err = ev.response?.error ?? ev.error ?? ev;
      const code = String(err?.code ?? "");
      throw new Plain(planWords(code, code.endsWith("usage_limit_exceeded") ? 429 : 0, `${code} ${String(err?.message ?? "").slice(0, 300)}`.trim()), code.endsWith("usage_limit_exceeded") ? 429 : 0);
    } else if (ev.type === "response.incomplete") throw new Plain(`ChatGPT cut the reply short (${ev.response?.incomplete_details?.reason ?? "no reason given"}). Try again.`);
  };
  for await (const chunk of res.body as any) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let cut = buffer.search(/\r?\n\r?\n/); cut >= 0; cut = buffer.search(/\r?\n\r?\n/)) {
      handle(buffer.slice(0, cut));
      buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
    }
  }
  handle(buffer);
  // OpenAI: a stream that ends without response.completed did not succeed.
  if (!done) throw new Plain("ChatGPT's reply stopped partway. Try again.");
  return text;
}

export async function planAsk(model: string, system: string, prompt: string) {
  const c = await token();
  try {
    return await stream(c.access_token, model, system, prompt);
  } catch (e) {
    if ((e as Plain).status !== 401) throw e;
    // One renewal and one more try, then stop: OpenAI asks apps not to loop on a refused sign-in.
    return stream((await token(c.access_token)).access_token, model, system, prompt);
  }
}

// --- Signing out -------------------------------------------------------------------

// Revokes the sign-in at OpenAI and forgets the tokens here. The hub's registration is kept for next time.
export async function signOut() {
  const c = await current();
  let confirmed = true;
  if (c?.refresh_token)
    try {
      const res = await fetch((await discovery()).revocation_endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: c.refresh_token, token_type_hint: "refresh_token", client_id: c.client_id }),
        signal: AbortSignal.timeout(20_000),
      });
      confirmed = res.ok;
    } catch {
      confirmed = false;
    }
  await dropSetting("siwc_cred");
  return { confirmed };
}
