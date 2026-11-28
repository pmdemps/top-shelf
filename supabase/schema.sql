-- Top Shelf schema. Run once in the Supabase SQL editor.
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

alter table threads enable row level security;
alter table messages enable row level security;
alter table tasks enable row level security;
alter table cellar enable row level security;
alter table connections enable row level security;
alter table settings enable row level security;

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
-- (repeat the policy for messages, tasks, cellar, connections and settings)
