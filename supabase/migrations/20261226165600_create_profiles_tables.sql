-- QuantReplay username-only cloud profiles schema (no login required)
-- Applied to project ipipyhpopeckrtbtbtxj (quantreplay) and verified with get_advisors.

create table if not exists public.profiles (
  username text primary key check (username ~ '^[a-z0-9][a-z0-9_-]{1,23}$'),
  display_name text not null,
  avatar_color text not null default '#2962FF',
  version integer not null default 2 check (version >= 1),
  updated_at bigint not null check (updated_at >= 0),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object')
);

create index if not exists profiles_updated_at_desc_idx
  on public.profiles (updated_at desc);

create table if not exists public.profile_state (
  username text primary key references public.profiles(username) on delete cascade,
  drawings jsonb not null default '[]'::jsonb check (jsonb_typeof(drawings) = 'array'),
  positions jsonb not null default '[]'::jsonb check (jsonb_typeof(positions) = 'array'),
  pending_orders jsonb not null default '[]'::jsonb check (jsonb_typeof(pending_orders) = 'array'),
  closed_trades jsonb not null default '[]'::jsonb check (jsonb_typeof(closed_trades) = 'array'),
  order_history jsonb not null default '[]'::jsonb check (jsonb_typeof(order_history) = 'array'),
  saved_runs jsonb not null default '[]'::jsonb check (jsonb_typeof(saved_runs) = 'array'),
  updated_at bigint not null check (updated_at >= 0)
);

-- Explicit Data API grants (least privilege for username-only anon access)
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.profile_state from anon, authenticated;

grant usage on schema public to anon;
grant select, insert, update, delete on table public.profiles to anon;
grant select, insert, update, delete on table public.profile_state to anon;

-- Enable Row Level Security on both exposed tables
alter table public.profiles enable row level security;
alter table public.profile_state enable row level security;

-- Username-only public access model (no Supabase Auth login required).
-- Policies explicitly target TO anon (never deprecated auth.role()).
-- UPDATE policies require a SELECT policy plus both USING and WITH CHECK.

drop policy if exists "profiles_anon_select" on public.profiles;
create policy "profiles_anon_select"
  on public.profiles
  for select
  to anon
  using (true);

drop policy if exists "profiles_anon_insert" on public.profiles;
create policy "profiles_anon_insert"
  on public.profiles
  for insert
  to anon
  with check (username ~ '^[a-z0-9][a-z0-9_-]{1,23}$' and updated_at >= 0);

drop policy if exists "profiles_anon_update" on public.profiles;
create policy "profiles_anon_update"
  on public.profiles
  for update
  to anon
  using (true)
  with check (username ~ '^[a-z0-9][a-z0-9_-]{1,23}$' and updated_at >= 0);

drop policy if exists "profiles_anon_delete" on public.profiles;
create policy "profiles_anon_delete"
  on public.profiles
  for delete
  to anon
  using (true);

drop policy if exists "profile_state_anon_select" on public.profile_state;
create policy "profile_state_anon_select"
  on public.profile_state
  for select
  to anon
  using (true);

drop policy if exists "profile_state_anon_insert" on public.profile_state;
create policy "profile_state_anon_insert"
  on public.profile_state
  for insert
  to anon
  with check (username ~ '^[a-z0-9][a-z0-9_-]{1,23}$' and updated_at >= 0);

drop policy if exists "profile_state_anon_update" on public.profile_state;
create policy "profile_state_anon_update"
  on public.profile_state
  for update
  to anon
  using (true)
  with check (username ~ '^[a-z0-9][a-z0-9_-]{1,23}$' and updated_at >= 0);

drop policy if exists "profile_state_anon_delete" on public.profile_state;
create policy "profile_state_anon_delete"
  on public.profile_state
  for delete
  to anon
  using (true);
