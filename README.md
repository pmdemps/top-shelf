# Top Shelf

A private hub where Claude, ChatGPT, Gemini, Grok and Muse work on the same question. Each AI pours one or two agents, and every agent has its own job.

## The rooms

| Room | What it is |
|---|---|
| The Bar | Ask a question, pick your bottles, pick a mode. Replies arrive one agent at a time. |
| Your Round | What needs you: an agent's question with its recommended answer one tap away, a proof that failed, a job that went quiet. |
| The Empties | Every past conversation. Search what was said, pin, rename, delete, or pick one back up. |
| The Tab | What each agent has open, written up as a bar check. Each job can say what "done" means and which jobs it waits on. |
| The Cellar | Notes handed to every agent before it answers. |
| Last Call | The last 24 hours, boiled down. Muse can pull the same brief. |
| Back Bar | "Who's drinking?" Connect each AI and choose how it pours. |

Modes at The Bar: **Round** (they answer in turn and read each other), **Debate** (two rounds), **Bartender** (they answer blind, then the Bartender serves the best answer), **Proof** (one writes it, the rest check it blind, and the hub counts the verdicts).

## Proof

Proof is for work that has to be right before it goes anywhere, code above all. No AI grades its own homework.

1. Pick three bottles or more. One is the coder (Rye unless you choose another); the rest are reviewers. At least one reviewer has to pour from a different AI than the coder.
2. Optionally say what done means, one item per line. Reviewers have to tick every item with evidence.
3. The coder writes the work. The reviewers then check it at the same time and blind: none of them sees another's review.
4. The hub reads each review and counts. A review needs a `VERDICT: PASS` or `VERDICT: FAIL` line; "looks good" is not a verdict, and a pass that lists a HIGH or MEDIUM finding or leaves an acceptance item unticked counts as a fail. No AI is asked to do the counting, so the count costs nothing.
5. **Proven** takes two passes, at least one from a different AI than the coder, and nobody failing it. A pass and a fail is a **split**, shown side by side.
6. Anything short of proven goes back to the coder with the findings. After the second failed round it stops and lands in Your Round, where you choose: go another round, accept it as is, or drop it. `PROOF_ROUNDS` changes the limit (1 to 4), so a loop can't run away with your plan.

Tap **Real catch** or **Noise** on any finding. Your Round keeps a scorecard from those marks, so after a while you know which reviewer earns its keep.

To hand reviewers a project's conventions, name a Cellar note "House rules: your project" and pick it under **Done means** at the Bar.

## Your Round

Agents are told not to guess at a call that is yours: spending money, deleting or sending something, picking between real alternatives. They stop and ask.

- A connected app asks with `ask_owner` on one of its jobs: what happened, what it needs, two to four options, and the one it recommends. The job shows as **needs you**.
- A coder in a proof round asks by replying with `NEEDS YOU` in place of the work.
- You answer with one tap on an option, or in your own words. A job goes back to working and its agent reads the answer in `my_jobs`; a proof round starts over with your answer in the conversation.
- A job left on **working** for a day with no update shows up as gone quiet (`STALE_HOURS` changes that).
- Whatever is waiting on you also leads Last Call, so Moonshine's brief opens with it.
- Every stop and answer is kept. The scorecard shows how often you took the recommended answer, which is the list of things worth approving automatically later.

## The menu

| Agent | AI | Job |
|---|---|---|
| Rye, Gin | Claude | Code; code review and security |
| Tequila, Rum | ChatGPT | Research; writing and study |
| Scotch | Gemini | Long documents and comparisons |
| Mezcal | Grok | Trends and news |
| Moonshine | Muse | Daily brief |

## How an AI can pour

| Way | What it means | Cost |
|---|---|---|
| ChatGPT sign-in | Sign in with ChatGPT in the Back Bar. Fully automatic, on your own ChatGPT plan. | Included in ChatGPT Plus or Pro |
| API key (top shelf) | Paste a key in the Back Bar. Fully automatic, on that AI's own model. | Gemini has a free tier; the others bill as you go |
| BYOB | The hub writes the order, you carry it to that AI's own app and paste the answer back. | Free with the app you already use |
| Barback | A small program on your computer carries BYOB orders to ChatGPT, Gemini, Grok or Muse's website, where you're signed in, and pours the answer back. Nothing to carry. | Free with the app you already use |
| App connector | The AI's own app (Claude, Muse, Grok) reaches into the hub and pours for its agents. Nothing to carry. | Your own account with that AI |
| Well pour | Another stocked AI answers in that agent's role. Every reply is labeled as a well pour. | Whatever the well costs (free on Gemini) |
| House account | Vercel AI Gateway runs every unstocked AI on its real model. | A card on file at Vercel |

What the AI companies allow, as of November 2026:

- **Claude**: no subscription sign-in for other apps, so the hub never holds one. The Claude app can reach in as a custom connector instead (see below). Otherwise key or BYOB.
- **ChatGPT**: "Sign in with ChatGPT" can run requests on a Plus or Pro plan. OpenAI offers it to open-source and locally hosted apps; a paid or remotely hosted closed app needs approval first (https://openai.com/form/sign-in-with-chatgpt-interest/). Built in: see below.
- **Grok**: subscription sign-in exists in some coding tools through xAI's own Grok Build client; there is no listed client registration for a new app.
- **Gemini**: free API key from Google AI Studio, no card. Google may use free-tier chats to improve its products.
- **Muse**: the Muse app has no sign-in for other apps, but Meta's Model API serves Muse Spark, the model it runs on, with a key from https://dev.meta.ai/api-keys/. The `-contributor` models cost less because Meta trains on those chats; the hub never picks one on its own. Your own Muse can still join by BYOB and pull Last Call as a custom API connector.

## The Barback

The Barback takes the carrying out of BYOB. It runs on your own computer, opens each AI's chat website in a browser you sign in to once, types the order in, waits for the whole answer, and pours it into the hub. No API keys and no plan sign-ins are held by the hub; the Barback has a key of its own that lets it see BYOB orders and pour them, nothing else.

1. In the Back Bar, set an AI to BYOB and tick it under **The Barback**. Claude isn't on the list: the Claude app pours for Rye and Gin through its own connector.
2. On your computer, with Node.js 20 or newer: `cd barback && npm install`.
3. Copy the setup line from the Back Bar and run it: `node barback.mjs setup <hub address> <barback key>`.
4. `node barback.mjs login`: sign in to each site in the window that opens, then close it. Sign-ins stay in `barback/profile`, apart from your everyday browser.
5. `node barback.mjs check` sends each site a test question. Then `node barback.mjs` starts the shift. Leave it running; the Back Bar shows it as on shift, and each site as signed in or needing you.

Things to know:

- It works the website like a person would, so it breaks when a site changes its page. `check` says which step failed. Fix it in `barback/sites.json` (only the parts that changed) without touching `sites.mjs`. The selectors are best guesses as of December 2026, Muse's most of all.
- Some AI companies' terms don't allow automated use of their consumer chat sites. The risk is to your own account there. An API key is the sanctioned route.
- ChatGPT orders go in temporary chats, so they stay out of your history. The other sites get a new chat per order.
- An order the Barback can't pour is handed back: it stays on the bar for you to carry by hand, and it gets another try in five minutes.

## Run it

```bash
npm install
cp .env.example .env.local   # set HUB_PASSWORD, HUB_SECRET, HUB_API_TOKEN
npm run dev
```

Open http://localhost:3000, log in, then stock the bar under Back Bar. Without Supabase it runs in memory mode and forgets everything on restart.

To keep data: create a Supabase project, run `supabase/schema.sql`, and set the Supabase variables from `.env.example`.

Updating a hub that already has data: run `supabase/schema.sql` again. It only adds what is new (the job fields, and the `stops` and `reviews` tables behind Your Round and Proof). If you use the publishable key with the `hub_all` policies, add that policy to `stops` and `reviews` too. The health check names anything that is missing.

## Deploy

Import into Vercel and add the same environment variables. AI keys are pasted in the app, not set as variables; they are encrypted with `HUB_SECRET` before they are stored.

Health check for a live deployment: `GET /api/selftest?token=<HUB_API_TOKEN>`.

## Sign in with ChatGPT

Back Bar, ChatGPT, Yes, **Use my ChatGPT plan**. The hub uses OpenAI's open-source sign-in flow (https://developers.openai.com/siwc): you register the hub as your own agent, and Tequila and Rum then answer on your ChatGPT plan. Nothing is billed to an API key.

- It turns on when the hub runs on your own computer, or when `SOURCE_URL` points at this code's public address. That mirrors OpenAI's rule: plan sign-in is for open-source and locally hosted apps.
- OpenAI sends the browser back to `http://127.0.0.1`. Running locally, the hub picks that up by itself. On a hosted hub the browser stops on a page that won't load; copy that page's address and tap **Paste and finish** in the Back Bar. Do it within a minute: the code in that address runs out fast.
- On a hosted hub your browser asks OpenAI for the sign-in itself, on the device that started it, and hands the hub the result. That follows OpenAI's order for remote hosts: complete the sign-in locally, then move the credentials over a secure channel.
- Plan use needs ChatGPT Plus or Pro, and you have to choose it on ChatGPT's screen during sign-in.
- If it fails, `GET /api/selftest?token=<HUB_API_TOKEN>&signin=1` shows a note of the last sign-in step. The note never holds a code or a token.
- The sign-in is stored encrypted with `HUB_SECRET` and renewed automatically. Sign out in the Back Bar, or disconnect Top Shelf in ChatGPT's settings.
- The plan route is strict: no stored responses, no output cap, streaming only. Usage counts against your ChatGPT plan; manage it at https://chatgpt.com/settings/usage.

## Hook up an AI's own app (Claude, Muse, Grok)

The hub serves a small MCP endpoint at `/api/mcp`. Add it to an AI's own app as a custom connector and that app can list the orders waiting on its agents, read each one, and pour the answers in, signed in as you on your own account. The hub never holds a sign-in for it.

- Back Bar, then the AI's card, **Pour from the ... app** shows what to paste. Each app has its own key and can pour for its own agents only: Claude for Rye and Gin, Muse for Moonshine, Grok for Mezcal.
- **Claude**: Customize, Connectors, Add custom connector, "No sign in", then a request header `Authorization: Bearer <key>`.
- **Muse**: send Muse the message the panel copies. It sets up the connector and asks for an API key; paste the key from **Copy key**. The key never goes into the chat.
- **Grok**: Connectors, New Connector, Custom, and paste the address the panel copies. That address has the key inside it (`/api/mcp/<key>`), so treat it like a password. Custom connectors depend on your Grok plan.
- **Shared brain:** the same connector gives every app a shared notebook (the Cellar: `save_note`, `find_notes`) and a job board (the Tab: `hand_off`, `my_jobs`, `update_job`, `ask_owner`). Say "save this for later" in one app, then "pick up my jobs" or "what did Claude decide about X" in another. Each app pays for itself on its own plan.
- **Jobs that hold up:** `hand_off` takes a "done means" list and the ids of jobs that have to finish first. An agent can't start a job whose blockers are open, can't close one with a list without saying how each item was met, and can't mark its own question answered.
- Then say "check the bar" in that app. A bar left open on the thread picks the answers up by itself.
- The endpoint takes the key from a bearer header, any other header, Basic auth, the address, or a query parameter, whichever the app uses. A refused caller is logged with header names only, never values.
- Keys are derived from `HUB_SECRET`. "Make a new key" in the panel retires the old one.
- The apps reach the hub's production address directly. If you ever switch on Vercel protection for production, they can't.
- ChatGPT's free and Go plans can't add a custom server, and Gemini's app has no such feature, so those two have no panel.

## Hook up Moonshine (Muse)

Back Bar, Muse, then copy the address and the token into a Muse custom API connector (bearer header). Ask Muse to pull it every evening.

## House rules

- Keep work material out of it. Proof sends the same code to several AI companies at once, so that goes double there: personal projects only, never an employer's or a customer's code.
- Each automatic reply is one model call. Debate and Bartender make several per question. A proof round is one call for the coder and one per reviewer, twice at most before it stops for you.
