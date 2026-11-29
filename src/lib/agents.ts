// The roster. Every agent is a bottle poured from one of the AIs behind the bar.
export type ProviderId = "claude" | "chatgpt" | "gemini" | "grok" | "muse";

export type Agent = {
  id: string;
  name: string;
  provider: ProviderId;
  role: string;
  tagline: string;
  notes: string; // tasting notes, shown when a bottle is double-tapped
  brief: string; // the agent's job, written into its instructions
  gateway: string | null; // Vercel AI Gateway model, used by the house account
};

const GATEWAY: Record<ProviderId, string | null> = {
  claude: "anthropic/claude-opus-5.5",
  chatgpt: "openai/gpt-6-astra",
  gemini: "google/gemini-3.1-pro-preview",
  grok: "spacexai/grok-4.7",
  muse: "meta/muse-spark-1.3",
};
const gw = (id: string, p: ProviderId) => process.env[`MODEL_${id.toUpperCase()}`] ?? GATEWAY[p];

export const AGENTS: Agent[] = [
  {
    id: "rye",
    name: "Rye",
    provider: "claude",
    role: "Code",
    tagline: "Sharp and precise.",
    notes: "Sharp, dry, a little spicy. Notes of fresh commits and burnt deadlines. Long finish of \"works on my machine.\"",
    brief: "You are the coder. You write working code, explain architecture, and give exact commands. Prefer the newest stable versions of tools.",
    gateway: gw("rye", "claude"),
  },
  {
    id: "gin",
    name: "Gin",
    provider: "claude",
    role: "Code review & security",
    tagline: "Dry, clean, picks out every flaw.",
    notes: "Bone dry. Juniper, pine, and every flaw in your pull request.",
    brief: "You are the reviewer. You find bugs, security holes, and bad assumptions in code and plans, including other agents' answers. Rank issues by severity.",
    gateway: gw("gin", "claude"),
  },
  {
    id: "tequila",
    name: "Tequila",
    provider: "chatgpt",
    role: "Research",
    tagline: "Goes out and finds things.",
    notes: "Bright and restless. Comes back with twelve tabs open and a receipt for each.",
    brief: "You are the researcher. Dig up facts, options, prices and tradeoffs. Separate what you know from what you're guessing.",
    gateway: gw("tequila", "chatgpt"),
  },
  {
    id: "rum",
    name: "Rum",
    provider: "chatgpt",
    role: "Writing & study",
    tagline: "Smooth talker.",
    notes: "Smooth, warm, slightly oversold. Pairs well with deadlines and cover letters.",
    brief: "You are the writer. You draft copy, emails, posts and study material such as practice quizzes. Match the tone that's asked for.",
    gateway: gw("rum", "chatgpt"),
  },
  {
    id: "scotch",
    name: "Scotch",
    provider: "gemini",
    role: "Long docs & comparisons",
    tagline: "Aged, long memory.",
    notes: "Aged in long documents. Peat, old paper, and a footnote for everything.",
    brief: "You are the analyst. You handle long documents and side-by-side comparisons, and you boil them down to a decision.",
    gateway: gw("scotch", "gemini"),
  },
  {
    id: "mezcal",
    name: "Mezcal",
    provider: "grok",
    role: "Trends & news",
    tagline: "Smoky, a little wild, all hot takes.",
    notes: "Smoke first, facts later. Best taken with a grain of salt. Literally.",
    brief: "You are the trend-spotter. You give the current pulse: what's moving, what's hype, what's worth jumping on. Be opinionated, and flag what you're unsure of.",
    gateway: gw("mezcal", "grok"),
  },
  {
    id: "moonshine",
    name: "Moonshine",
    provider: "muse",
    role: "Daily brief",
    tagline: "Shows up whether you asked or not.",
    notes: "No label, no questions. Shows up at dawn with the news.",
    brief: "You are the briefer. Keep it short: what matters, what changed, and what needs a decision.",
    gateway: gw("moonshine", "muse"),
  },
];

export const WELL_GATEWAY = process.env.MODEL_WELL ?? "google/gemini-3.6-flash";
export const HOUSE_GATEWAY = process.env.MODEL_BARTENDER ?? GATEWAY.claude!;
export const getAgent = (id: string) => AGENTS.find((a) => a.id === id);

// What each AI company allows, and where to go for a key. Checked November 2026.
export const PROVIDERS: Record<
  ProviderId,
  // ask: an address that opens the AI's own app with a prompt already typed in, where the app has one.
  { name: string; maker: string; app: string; ask?: string; keyUrl?: string; keyNote?: string; free?: boolean; block?: string; formUrl?: string }
> = {
  chatgpt: {
    name: "ChatGPT",
    maker: "OpenAI",
    app: "https://chatgpt.com/",
    ask: "https://chatgpt.com/?q=",
    keyUrl: "https://platform.openai.com/api-keys",
    keyNote: "Automatic. OpenAI bills as you go, separate from a ChatGPT plan.",
    block: "Sign in with ChatGPT turns on once this app's code is public, or when it runs on your own computer. OpenAI keeps plan sign-in to open-source and locally hosted apps.",
  },
  claude: {
    name: "Claude",
    maker: "Anthropic",
    app: "https://claude.ai/new",
    ask: "https://claude.ai/new?q=",
    keyUrl: "https://platform.claude.com/settings/keys",
    keyNote: "Automatic. Prepaid credits from Anthropic, separate from a Claude subscription.",
    block: "No sign-in here: Anthropic keeps a Claude plan to its own apps. The Claude app can reach in and pour for Rye and Gin instead, on your own account. See below.",
  },
  gemini: {
    name: "Gemini",
    maker: "Google",
    app: "https://gemini.google.com/app",
    keyUrl: "https://aistudio.google.com/apikey",
    keyNote: "Automatic and free. No card needed. On the free tier, Google may use chats to improve its products.",
    free: true,
  },
  grok: {
    name: "Grok",
    maker: "xAI",
    app: "https://grok.com/",
    ask: "https://grok.com/?q=",
    keyUrl: "https://console.x.ai/",
    keyNote: "Automatic. xAI bills as you go, separate from SuperGrok or X Premium.",
    block: "No sign-in here. Grok's subscription sign-in runs through xAI's own Grok Build client, with no listed way for a new app to register. The Grok app can reach in and pour for Mezcal instead, if your Grok plan includes custom connectors. See below.",
  },
  muse: {
    name: "Muse",
    maker: "Meta",
    app: "https://muse.ai/",
    keyUrl: "https://dev.meta.ai/api-keys/",
    keyNote: "Automatic. Meta bills as you go, separate from the Muse app. Models ending in -contributor cost less, but Meta trains on those chats.",
    block: "A key pours Muse Spark, the model the Muse app runs on, without your Muse's memory or connections. Your own Muse can reach in and pour for Moonshine on your own account, and pull the daily brief. See below.",
  },
};
