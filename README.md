# Top Shelf

A private hub where Claude, ChatGPT, Gemini, Grok and Muse work on the same question. Each AI pours one or two agents, and every agent has its own job.

## The rooms

| Room | What it is |
|---|---|
| The Bar | Ask a question, pick your bottles, pick a mode. Replies arrive one agent at a time. |
| The Empties | Every past conversation. Search what was said, pin, rename, delete, or pick one back up. |
| The Tab | What each agent has open, written up as a bar check. |
| The Cellar | Notes handed to every agent before it answers. |
| Last Call | The last 24 hours, boiled down. Muse can pull the same brief. |
| Back Bar | "Who's drinking?" Connect each AI and choose how it pours. |

Modes at The Bar: **Round** (they answer in turn and read each other), **Debate** (two rounds), **Bartender** (they answer blind, then the Bartender serves the best answer).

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
| Claude app connector | The Claude app reaches into the hub and pours for Rye and Gin. Nothing to carry. | Your own Claude plan |
| Well pour | Another stocked AI answers in that agent's role. Every reply is labeled as a well pour. | Whatever the well costs (free on Gemini) |
| House account | Vercel AI Gateway runs every unstocked AI on its real model. | A card on file at Vercel |

What the AI companies allow, as of November 2026:

- **Claude**: no subscription sign-in for other apps, so the hub never holds one. The Claude app can reach in as a custom connector instead (see below). Otherwise key or BYOB.
- **ChatGPT**: "Sign in with ChatGPT" can run requests on a Plus or Pro plan. OpenAI offers it to open-source and locally hosted apps; a paid or remotely hosted closed app needs approval first (https://openai.com/form/sign-in-with-chatgpt-interest/). Built in: see below.
- **Grok**: subscription sign-in exists in some coding tools through xAI's own Grok Build client; there is no listed client registration for a new app.
- **Gemini**: free API key from Google AI Studio, no card. Google may use free-tier chats to improve its products.
- **Muse**: the Muse app has no sign-in for other apps, but Meta's Model API serves Muse Spark, the model it runs on, with a key from https://dev.meta.ai/api-keys/. The `-contributor` models cost less because Meta trains on those chats; the hub never picks one on its own. Your own Muse can still join by BYOB and pull Last Call as a custom API connector.

## Run it

```bash
npm install
cp .env.example .env.local   # set HUB_PASSWORD, HUB_SECRET, HUB_API_TOKEN
npm run dev
```

Open http://localhost:3000, log in, then stock the bar under Back Bar. Without Supabase it runs in memory mode and forgets everything on restart.

To keep data: create a Supabase project, run `supabase/schema.sql`, and set the Supabase variables from `.env.example`.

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

## Hook up the Claude app (Rye and Gin)

The hub serves a small MCP endpoint at `/api/mcp`. Add it to Claude as a custom connector and the Claude app can list the orders waiting on Rye and Gin, read each one, and pour the answers in, on your own Claude plan.

- Back Bar, Claude, **Pour from the Claude app** shows the address and the key to paste. In Claude: Customize, Connectors, Add custom connector, "No sign in", then a request header `Authorization: Bearer <key>`.
- Then say "check the bar" in any Claude chat with the connector on. A bar left open on that thread picks the answers up by itself.
- The key is derived from `HUB_SECRET`. "Make a new key" in the same panel retires the old one.
- Behind Vercel's login wall the Claude app needs a way through: add a Protection Bypass for Automation secret in the project's Deployment Protection settings and redeploy. The panel then shows a second header, `x-vercel-protection-bypass`. The wall stays up for everyone else.
- The connector can read conversations and pour as Rye and Gin. It cannot pour as any other AI's agents.

## Hook up Moonshine (Muse)

Back Bar, Muse, then copy the address and the token into a Muse custom API connector (bearer header). Ask Muse to pull it every evening. Vercel's deployment protection has to be off, or Muse can't reach it.

## House rules

- Keep work material out of it.
- Each automatic reply is one model call. Debate and Bartender make several per question.
