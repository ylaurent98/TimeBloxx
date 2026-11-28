-- Server-only storage for the public live dashboard (/live.html).
-- Holds the Whoop tokens the server uses to read your data. Row level security is on and there are
-- no policies, so the browser (anon key) can't read or write it; only the server's service role key can.
create table if not exists public.live_secrets (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.live_secrets enable row level security;
