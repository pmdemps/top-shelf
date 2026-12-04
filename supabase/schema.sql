-- Top Shelf schema. Run it in the Supabase SQL editor. It is safe to run again: after an update, running
-- the whole file adds whatever is new (the last section) and leaves your data alone.
-- Row-level security is on with no policies, so only the server (service role key) can touch these tables.

create table if not exists threads (
  id text primary key,
  title text not null,
  preview text,
  agents text[] not null default '{}',
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists threads_recent on threads (pinned desc, updated_at desc);

create table if not exists messages (
  id uuid primary key,
  thread text not null,
  author text not null, -- "you", an agent id, or "bartender"
  content text not null,
  meta jsonb,           -- questions: {agents, mode}; replies: {pour, model}
  created_at timestamptz not null default now()
);
create index if not exists messages_thread_time on messages (thread, created_at desc);

create table if not exists tasks (
  id uuid primary key,
  agent_id text not null,
  title text not null,
  status text not null default 'queued' check (status in ('queued','working','done','blocked')),
  note text,
  acceptance jsonb not null default '[]'::jsonb, -- what "done" means for this job, as a list of strings
  blocked_by jsonb not null default '[]'::jsonb, -- ids of the jobs that have to finish first
  updated_at timestamptz not null default now()
);

create table if not exists cellar (
  id uuid primary key,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists connections (
  provider text primary key, -- chatgpt | claude | gemini | grok | muse
  mode text not null default 'auto', -- key | byob | well | off | auto
  secret text,               -- the API key, encrypted by the app with HUB_SECRET
  hint text,
  model text,
  models jsonb,
  meta jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists settings (
  key text primary key,
  value jsonb,
  updated_at timestamptz not null default now()
);

-- Stops: an agent hit a decision that belongs to the owner and asked instead of guessing.
-- Open ones show in Your Round; answered ones are the log.
create table if not exists stops (
  id uuid primary key,
  kind text not null default 'job' check (kind in ('job','proof')),
  task uuid,             -- the job on the Tab it belongs to, if any
  thread text,           -- the conversation it belongs to, if any
  agent text not null,
  title text not null,
  happened text not null default '',
  need text not null default '',
  options jsonb not null default '[]'::jsonb,
  recommend text,
  why text,
  detail jsonb,          -- for a failed proof: that round's verdicts, side by side
  answer text,
  took_recommended boolean,
  asked_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists stops_open on stops (answered_at, asked_at desc);

-- Reviews: one row per blind review in a proof round. The scorecard is built from these.
create table if not exists reviews (
  id uuid primary key,
  thread text not null,
  message uuid,
  round int not null default 1,
  agent text not null,
  via text,              -- the AI that really wrote it
  model text,
  verdict text not null check (verdict in ('pass','fail','none')),
  findings jsonb not null default '[]'::jsonb, -- [{sev, title, detail, mark}]
  created_at timestamptz not null default now()
);
create index if not exists reviews_recent on reviews (created_at desc);

-- Updating an older hub: these add what Your Round and Proof need to tables that already exist.
alter table tasks add column if not exists acceptance jsonb not null default '[]'::jsonb;
alter table tasks add column if not exists blocked_by jsonb not null default '[]'::jsonb;

alter table threads enable row level security;
alter table messages enable row level security;
alter table tasks enable row level security;
alter table cellar enable row level security;
alter table connections enable row level security;
alter table settings enable row level security;
alter table stops enable row level security;
alter table reviews enable row level security;

-- Alternative to the service role key: use the publishable key and let in only requests that carry
-- a secret header. Replace CHANGE_ME, set SUPABASE_KEY and SUPABASE_HUB_KEY, then run:
--
-- create schema if not exists private;
-- create or replace function private.is_hub() returns boolean language sql stable set search_path = '' as $$
--   select coalesce(current_setting('request.headers', true)::json->>'x-hub-key', '') = 'CHANGE_ME'
-- $$;
-- grant usage on schema private to anon;
-- grant execute on function private.is_hub() to anon;
-- create policy hub_all on threads for all to anon using (private.is_hub()) with check (private.is_hub());
-- (repeat the policy for messages, tasks, cellar, connections, settings, stops and reviews)
