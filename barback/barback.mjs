#!/usr/bin/env node
// The Barback: carries Top Shelf BYOB orders to each AI's chat website, in a browser you're signed in to,
// and pours the answers back into the hub. Runs on your own computer; no API keys.
//
//   node barback.mjs setup <hub address> <barback key>   save where the hub is (the Back Bar gives you this line)
//   node barback.mjs login                               open each AI's site so you can sign in once
//   node barback.mjs check [ai]                          send each site a test question and show what came back
//   node barback.mjs                                     start the shift: watch the bar and carry orders
//
// Options: --headless (no browser window; some sites refuse it), --every=<seconds> (how often to look, default 10)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITES } from "./sites.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG = join(HERE, "config.json");
const OVERRIDES = join(HERE, "sites.json");
const PROFILE = join(HERE, "profile"); // the browser's own sign-ins, kept apart from your everyday browser

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")).map(([k, v]) => [k, v ?? true]));
const [command = "run", ...rest] = args.filter((a) => !a.startsWith("--"));
const EVERY = Math.max(5, Number(flags.every) || 10) * 1000;
const ANSWER_MS = 5 * 60_000; // longest the Barback waits for one answer
const SETTLE_MS = 4_000; // an answer counts as finished once it stops changing for this long
const RETRY_MS = 5 * 60_000; // a failed order is left alone this long before it's tried again

const say = (...m) => console.log(`[${new Date().toLocaleTimeString()}]`, ...m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sites() {
  const extra = existsSync(OVERRIDES) ? JSON.parse(readFileSync(OVERRIDES, "utf8")) : {};
  return Object.fromEntries(Object.entries(SITES).map(([id, s]) => [id, { ...s, ...(extra[id] ?? {}) }]));
}
function config() {
  if (!existsSync(CONFIG)) {
    console.error("Not set up yet. In the hub, open the Back Bar, find The Barback, and copy the setup command.");
    process.exit(1);
  }
  return JSON.parse(readFileSync(CONFIG, "utf8"));
}

// --- Talking to the hub ---------------------------------------------------------

async function hub(body) {
  const { hub: url, key } = config();
  const res = await fetch(`${url}/api/barback`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error ?? `The hub said ${res.status}`), { status: res.status });
  return j;
}

// --- Driving a website ----------------------------------------------------------

async function browser() {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    console.error("Playwright isn't installed. In the barback folder, run: npm install");
    process.exit(1);
  }
  const opts = {
    headless: !!flags.headless,
    viewport: null,
    // Look like an ordinary browser, so sign-in pages don't refuse it out of hand.
    args: ["--disable-blink-features=AutomationControlled", "--start-maximized"],
    ignoreDefaultArgs: ["--enable-automation"],
  };
  try {
    return await chromium.launchPersistentContext(PROFILE, { ...opts, channel: "chrome" }); // your installed Chrome
  } catch {
    try {
      return await chromium.launchPersistentContext(PROFILE, opts); // Playwright's own Chromium
    } catch (e) {
      console.error(`Couldn't start a browser: ${e.message}\nInstall Google Chrome, or run: npx playwright install chromium`);
      process.exit(1);
    }
  }
}

// The first element on the page that matches any of a site's options and is showing.
async function find(page, selector, ms) {
  const end = Date.now() + ms;
  do {
    for (const one of selector.split(",").map((s) => s.trim()).filter(Boolean)) {
      const all = page.locator(one);
      const n = await all.count().catch(() => 0);
      for (let i = n - 1; i >= 0; i--) if (await all.nth(i).isVisible().catch(() => false)) return all.nth(i);
    }
    await sleep(300);
  } while (Date.now() < end);
  return null;
}
const countOf = (page, selector) => page.locator(selector).count().catch(() => 0);
const lastText = async (page, selector) => {
  const all = page.locator(selector);
  const n = await all.count().catch(() => 0);
  return n ? ((await all.nth(n - 1).innerText().catch(() => "")) ?? "").trim() : "";
};

class SignedOut extends Error {}

async function ready(page, site) {
  await page.goto(site.newChat, { waitUntil: "domcontentloaded", timeout: 45_000 });
  const input = await find(page, site.input, 20_000);
  if (input) return input;
  if (await find(page, site.signedOut, 500)) throw new SignedOut(`Signed out of ${site.name}. Run: node barback.mjs login.`);
  throw new Error(`Couldn't find ${site.name}'s message box. Its page may have changed: fix "input" in sites.json.`);
}

// Types one order into a fresh chat, sends it, and waits for the whole answer.
async function ask(page, site, prompt) {
  const input = await ready(page, site);
  const before = await countOf(page, site.reply);
  await input.click();
  await input.fill(prompt);
  await sleep(400);
  const send = await find(page, site.send, 3_000);
  if (send && (await send.isEnabled().catch(() => false))) await send.click();
  else await input.press("Enter");

  // Wait for a new reply to show up.
  const start = Date.now();
  while ((await countOf(page, site.reply)) <= before) {
    if (Date.now() - start > 90_000) throw new Error(`${site.name} didn't start answering, or its reply moved: fix "reply" in sites.json.`);
    await sleep(500);
  }
  // Then wait until it stops changing and the Stop button is gone.
  let text = "";
  let still = Date.now();
  while (Date.now() - start < ANSWER_MS) {
    await sleep(800);
    const now = await lastText(page, site.reply);
    const busy = !!(await find(page, site.busy, 0));
    if (now !== text || busy || !now) {
      text = now;
      still = Date.now();
    } else if (Date.now() - still >= SETTLE_MS) break;
  }
  if (!text) throw new Error(`${site.name}'s answer came back empty.`);
  if (text === prompt.trim() || (prompt.includes(text) && text.length > 200)) throw new Error(`Read the order back instead of ${site.name}'s answer: fix "reply" in sites.json.`);
  return text;
}

// --- Commands ---------------------------------------------------------------------

async function setup() {
  const [url, key] = rest;
  if (!url || !key || !/^https?:\/\//.test(url) || !key.startsWith("bb_")) {
    console.error("Usage: node barback.mjs setup <hub address> <barback key>. Copy the exact line from the Back Bar.");
    process.exit(1);
  }
  writeFileSync(CONFIG, JSON.stringify({ hub: url.replace(/\/$/, ""), key }, null, 2), { mode: 0o600 });
  const { carrying } = await hub({ action: "checkin" });
  say(`Saved. The hub answered. Carrying for: ${carrying.length ? carrying.map((p) => SITES[p].name).join(", ") : "nobody yet (tick some AIs in the Back Bar and set them to BYOB)"}.`);
  say("Next: node barback.mjs login");
}

async function which() {
  if (rest[0]) {
    if (!SITES[rest[0]]) throw new Error(`No site called ${rest[0]}. Pick one of: ${Object.keys(SITES).join(", ")}`);
    return [rest[0]];
  }
  const { carrying } = await hub({ action: "checkin" }).catch(() => ({ carrying: [] }));
  return carrying.length ? carrying : Object.keys(SITES);
}

async function login() {
  const list = await which();
  const all = sites();
  const ctx = await browser();
  for (const id of list) await (await ctx.newPage()).goto(all[id].login).catch(() => {});
  say(`Opened ${list.map((id) => all[id].name).join(", ")}. Sign in to each one, then close the browser window.`);
  await new Promise((r) => ctx.on("close", r));
  say("Saved. Next: node barback.mjs check");
}

async function check() {
  const list = await which();
  const all = sites();
  const ctx = await browser();
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const report = {};
  for (const id of list) {
    try {
      const text = await ask(page, all[id], "This is a connection test. Reply with the single word: ready");
      report[id] = { ok: true, note: null };
      say(`${all[id].name}: OK. It said "${text.slice(0, 80)}"`);
    } catch (e) {
      report[id] = { ok: false, note: e.message };
      say(`${all[id].name}: FAILED. ${e.message}`);
    }
  }
  await hub({ action: "checkin", sites: report }).catch(() => {});
  await ctx.close();
}

async function run() {
  config();
  const all = sites();
  const ctx = await browser();
  const pages = {};
  const page = async (id) => (pages[id] && !pages[id].isClosed() ? pages[id] : (pages[id] = await ctx.newPage()));
  const status = {};
  const skip = new Map(); // "thread:agent" -> when it may be tried again
  let stop = false;
  const quit = async () => {
    if (stop) process.exit(0);
    stop = true;
    say("Closing up.");
    await ctx.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  ctx.on("close", () => !stop && (say("The browser closed. Shift over."), process.exit(0)));

  say("On shift. Watching the bar. Press Ctrl+C to stop.");
  let quietSince = 0;
  while (!stop) {
    try {
      const { carrying } = await hub({ action: "checkin", sites: status });
      for (const k of Object.keys(status)) delete status[k];
      const { orders } = await hub({ action: "orders" });
      const due = orders.filter((o) => (skip.get(`${o.thread}:${o.agent}`) ?? 0) < Date.now());
      if (!due.length && Date.now() - quietSince > 10 * 60_000) {
        say(carrying.length ? `Nothing waiting. Carrying for ${carrying.map((p) => all[p].name).join(", ")}.` : "Nothing to carry: tick some AIs under The Barback in the Back Bar, and set them to BYOB.");
        quietSince = Date.now();
      }
      for (const o of due) {
        const site = all[o.provider];
        const tag = `${o.thread}:${o.agent}`;
        let claimed;
        try {
          claimed = await hub({ action: "claim", thread: o.thread, agent: o.agent, provider: o.provider });
        } catch (e) {
          if (e.status !== 409) say(`Couldn't take ${o.name}'s order: ${e.message}`);
          continue;
        }
        say(`Carrying ${o.name}'s order to ${site.name}: "${o.title}"`);
        try {
          const answer = await ask(await page(o.provider), site, claimed.order);
          await hub({ action: "pour", thread: o.thread, agent: o.agent, provider: o.provider, answer, model: `${site.name} website` });
          status[o.provider] = { ok: true };
          say(`Poured ${o.name} (${answer.length} characters).`);
        } catch (e) {
          await hub({ action: "release", thread: o.thread, agent: o.agent, provider: o.provider }).catch(() => {});
          status[o.provider] = { ok: false, note: e.message };
          skip.set(tag, Date.now() + RETRY_MS);
          say(`${o.name}: ${e.message.replace(/\.?$/, ".")} Leaving it for you to carry by hand, or for another try in 5 minutes.`);
        }
      }
      // Tell the hub straight away how each site did, so the Back Bar shows it without waiting a round.
      if (Object.keys(status).length) {
        await hub({ action: "checkin", sites: status });
        for (const k of Object.keys(status)) delete status[k];
      }
    } catch (e) {
      say(e.status === 401 ? "The hub turned the key down. Copy the setup command from the Back Bar again." : `Couldn't reach the hub: ${e.message}`);
      if (e.status === 401) await quit();
    }
    await sleep(EVERY);
  }
}

const COMMANDS = { setup, login, check, run };
if (!COMMANDS[command]) {
  console.error(`Unknown command "${command}". Use: setup, login, check, or nothing to start the shift.`);
  process.exit(1);
}
COMMANDS[command]().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
