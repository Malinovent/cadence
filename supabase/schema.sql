-- Cadence sync schema for Supabase.
-- Paste the whole file into the Supabase SQL Editor and press Run.
-- Safe to run more than once: every statement is idempotent.

-- One row per user: the whole Cadence document.
-- updated_at is the time of the last edit ON THE DEVICE that wrote it (not now()),
-- so last-write-wins compares edit times across devices.
create table if not exists public.cadence_state (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null,
  updated_at timestamptz not null
);

-- Pro is sync (JP, 2026-11-17). Who has Pro lives in `entitlements`, by email: `early_bird` is
-- the lifetime purchase (set by the Paddle webhook, see the site repo), `pro` is Pro given by hand.
-- The same table as the site's supabase/presale.sql; created here too so either file can run first.
create table if not exists public.entitlements (
  email           text primary key,                 -- lower-cased; matched to the signed-in email
  early_bird      boolean not null default false,
  source_order_id text,
  updated_at      timestamptz not null default now()
);
alter table public.entitlements add column if not exists pro boolean not null default false;
alter table public.entitlements enable row level security;

drop policy if exists "entitlements: read own" on public.entitlements;
create policy "entitlements: read own"
  on public.entitlements
  for select
  to authenticated
  using (email = lower((select auth.jwt() ->> 'email')));

-- Table privileges: a signed-in person may read entitlements (the policy above still limits
-- that to their own row); anonymous visitors get nothing. Without this grant the browser's own
-- read fails with 42501 before any policy runs, which the app can only report as "sync error".
-- has_pro() is security definer, so the server side keeps working and the break is client-only.
revoke all on table public.entitlements from anon, authenticated;
grant select on table public.entitlements to authenticated;

-- Does the signed-in email have Pro? security definer: reads only the caller's own row.
create or replace function public.has_pro()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.entitlements e
    where e.email = lower(auth.jwt() ->> 'email')
      and (e.pro or e.early_bird)
  );
$$;

revoke execute on function public.has_pro() from public, anon;
grant execute on function public.has_pro() to authenticated;

-- People who already synced before Pro existed keep it: an email with a synced copy and no
-- entitlements row yet gets pro = true. A row that already exists is never changed here, so
-- running this file again doesn't give Pro back to someone refunded.
insert into public.entitlements (email, pro)
select lower(u.email), true
from public.cadence_state s
join auth.users u on u.id = s.user_id
where u.email is not null
on conflict (email) do nothing;

-- Row Level Security: each signed-in user sees and writes only their own row, and only with Pro.
alter table public.cadence_state enable row level security;

drop policy if exists "cadence_state: select own" on public.cadence_state;
create policy "cadence_state: select own"
  on public.cadence_state
  for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.has_pro()));

drop policy if exists "cadence_state: insert own" on public.cadence_state;
create policy "cadence_state: insert own"
  on public.cadence_state
  for insert
  to authenticated
  with check (user_id = (select auth.uid()) and (select public.has_pro()));

drop policy if exists "cadence_state: update own" on public.cadence_state;
create policy "cadence_state: update own"
  on public.cadence_state
  for update
  to authenticated
  using (user_id = (select auth.uid()) and (select public.has_pro()))
  with check (user_id = (select auth.uid()) and (select public.has_pro()));

-- No delete policy: the app never deletes rows (deleting the auth user cascades).

-- Table privileges: signed-in users may read, insert and update (RLS still applies);
-- anonymous visitors get nothing.
revoke all on table public.cadence_state from anon, authenticated;
grant select, insert, update on table public.cadence_state to authenticated;

-- Atomic last-write-wins write.
-- Inserts the caller's row, or overwrites it only when the stored updated_at is
-- older than p_updated_at. Always returns the row that is now stored: ours if we
-- won, the newer server copy if we lost. Runs with the caller's rights (RLS applies).
create or replace function public.push_state(p_data jsonb, p_updated_at timestamptz)
returns table (data jsonb, updated_at timestamptz)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'push_state: not signed in' using errcode = '42501';
  end if;

  insert into public.cadence_state as s (user_id, data, updated_at)
  values (v_uid, p_data, p_updated_at)
  on conflict (user_id) do update
    set data = excluded.data,
        updated_at = excluded.updated_at
    where s.updated_at < excluded.updated_at;

  return query
    select s.data, s.updated_at
    from public.cadence_state as s
    where s.user_id = v_uid;
end;
$$;

revoke execute on function public.push_state(jsonb, timestamptz) from public, anon;
grant execute on function public.push_state(jsonb, timestamptz) to authenticated;

-- Delete my account (Quebec Law 25; JP, 2026-11-07). Deletes the caller's synced copy and their
-- sign-in (the auth user; its sessions go with it). The device keeps its own copy. Purchase and
-- early-bird rows, kept by email for tax records, aren't touched here.
-- security definer: only the database owner may delete from auth.users. It acts on auth.uid()
-- alone, so nobody can delete anyone else.
create or replace function public.delete_my_account()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'delete_my_account: not signed in' using errcode = '42501';
  end if;
  delete from public.cadence_state where user_id = v_uid;
  delete from auth.users where id = v_uid;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Block reminders (JP, 2026-12-16). Reminders are free: nothing below depends on has_pro().
-- Each device works out when its own reminders are due and uploads only what a notification
-- needs (the time and the line to show); a scheduled job sends them. Rows are keyed per DEVICE
-- (the push endpoint), never per person, so two devices on one free account, which cannot sync
-- and so hold different weeks, never replace each other's rows.
create table if not exists public.push_subscriptions (
  user_id    uuid not null references auth.users (id) on delete cascade,
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

-- (user_id, endpoint) is unique so reminders can reference the PAIR: the foreign key below then
-- guarantees a reminder's owner is its device's owner, even for a direct write that skips
-- set_reminders (foreign key checks bypass RLS, so the constraint itself has to say it).
-- endpoint stays the table's own primary key. add constraint has no "if not exists", hence the guard.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'push_subscriptions_user_endpoint_key'
      and conrelid = 'public.push_subscriptions'::regclass
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_user_endpoint_key unique (user_id, endpoint);
  end if;
end
$$;

create table if not exists public.reminders (
  user_id  uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  block_id text not null,
  at       timestamptz not null,
  title    text not null,
  body     text not null,
  sent_at  timestamptz,
  primary key (endpoint, block_id),
  foreign key (user_id, endpoint) references public.push_subscriptions (user_id, endpoint) on delete cascade
);

alter table public.push_subscriptions enable row level security;
alter table public.reminders enable row level security;

-- reminders: policies begin
-- (a test reads between these two markers: every policy here must name auth.uid() and none may
-- mention Pro. Keep all eight between them.)
drop policy if exists "push_subscriptions: select own" on public.push_subscriptions;
create policy "push_subscriptions: select own"
  on public.push_subscriptions
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "push_subscriptions: insert own" on public.push_subscriptions;
create policy "push_subscriptions: insert own"
  on public.push_subscriptions
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "push_subscriptions: update own" on public.push_subscriptions;
create policy "push_subscriptions: update own"
  on public.push_subscriptions
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "push_subscriptions: delete own" on public.push_subscriptions;
create policy "push_subscriptions: delete own"
  on public.push_subscriptions
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "reminders: select own" on public.reminders;
create policy "reminders: select own"
  on public.reminders
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "reminders: insert own" on public.reminders;
create policy "reminders: insert own"
  on public.reminders
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "reminders: update own" on public.reminders;
create policy "reminders: update own"
  on public.reminders
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "reminders: delete own" on public.reminders;
create policy "reminders: delete own"
  on public.reminders
  for delete
  to authenticated
  using (user_id = (select auth.uid()));
-- reminders: policies end

-- Table privileges, pinned rather than left to Supabase defaults: a missing grant fails with
-- 42501 before any policy runs, which the app can only report as "sync error".
revoke all on table public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;
revoke all on table public.reminders from anon, authenticated;
grant select, insert, update, delete on table public.reminders to authenticated;

-- Replace this device's reminders with the given set. p_reminders is a JSON array of
-- { blockId, at (ISO 8601 string), title, body }.
-- A reminder fires once per block per moment and re-arms when that moment changes: on conflict
-- the time and text are refreshed, and sent_at is cleared ONLY when the stored moment differs
-- from the new one. Re-uploading the same week leaves a sent reminder sent; a block moved, or a
-- lead time changed, or the same block standing in next week, is a new moment and rings again.
-- Rows of this device that are not in the set are deleted (reminder turned off, block deleted);
-- an empty array therefore deletes them all.
-- Elements without a blockId or an at are skipped, so an incomplete element can neither fail the
-- whole upload nor (via a NULL in a NOT IN list) stop the clean-up: the ids are collected with
-- nulls already gone and compared with <> all, which is true for every row when the array is empty.
-- An `at` that is present but is not a timestamp is another matter: the cast below raises and the
-- whole statement fails. The only caller sends Date.toISOString(), so that cannot arise from the app.
-- Runs with the caller's rights (RLS applies); the endpoint must be one of the caller's own.
create or replace function public.set_reminders(p_endpoint text, p_reminders jsonb)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_ids text[];
  v_in jsonb;
begin
  if v_uid is null then
    raise exception 'set_reminders: not signed in' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.push_subscriptions s
    where s.endpoint = p_endpoint and s.user_id = v_uid
  ) then
    raise exception 'set_reminders: not your device' using errcode = '42501';
  end if;
  if p_reminders is null or jsonb_typeof(p_reminders) <> 'array' then
    raise exception 'set_reminders: p_reminders must be a JSON array' using errcode = '22023';
  end if;

  -- Valid elements only, one per blockId (the last one given wins), as clean JSON rows.
  select coalesce(jsonb_agg(x.row order by x.block_id), '[]'::jsonb) into v_in
  from (
    select distinct on (e.value ->> 'blockId')
           e.value ->> 'blockId' as block_id,
           jsonb_build_object(
             'block_id', e.value ->> 'blockId',
             'at', e.value ->> 'at',
             'title', coalesce(e.value ->> 'title', ''),
             'body', coalesce(e.value ->> 'body', '')
           ) as row
    from jsonb_array_elements(p_reminders) with ordinality as e (value, n)
    where jsonb_typeof(e.value) = 'object'
      and e.value ->> 'blockId' is not null
      and e.value ->> 'at' is not null
    order by e.value ->> 'blockId', e.n desc
  ) x;

  select coalesce(array_agg(i.block_id), '{}'::text[]) into v_ids
  from jsonb_to_recordset(v_in) as i (block_id text);

  insert into public.reminders as r (user_id, endpoint, block_id, at, title, body)
  select v_uid, p_endpoint, i.block_id, i.at, i.title, i.body
  from jsonb_to_recordset(v_in) as i (block_id text, at timestamptz, title text, body text)
  on conflict (endpoint, block_id) do update
    set at = excluded.at,
        title = excluded.title,
        body = excluded.body,
        sent_at = case when r.at is distinct from excluded.at then null else r.sent_at end;

  delete from public.reminders r
  where r.endpoint = p_endpoint and r.block_id <> all (v_ids);
end;
$$;

revoke execute on function public.set_reminders(text, jsonb) from public, anon;
grant execute on function public.set_reminders(text, jsonb) to authenticated;

-- The sender (supabase/functions/send-reminders) asks once a minute for the rows that are armed and
-- already due. A partial index over the armed rows only answers that without reading the table, and
-- stays small: a row leaves the index the moment it is marked sent.
create index if not exists reminders_due_idx on public.reminders (at) where sent_at is null;

-- ---------------------------------------------------------------------------
-- Sending the reminders: the one part of this file JP runs by hand.
--
-- It is left commented out on purpose. cron.schedule has to carry the project's service_role key,
-- which must never be committed, and pg_cron / pg_net are enabled per project. docs/REMINDERS_SETUP.md
-- is the click-through; in short, copy the block below into the SQL editor with YOUR_PROJECT_REF and
-- YOUR_SERVICE_ROLE_KEY filled in from the dashboard, and run it once.
--
-- To change the schedule later, run select cron.unschedule('send-reminders'); first.
--
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- select cron.schedule(
--   'send-reminders',
--   '* * * * *',
--   $$
--   select net.http_post(
--     url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/send-reminders',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer YOUR_SERVICE_ROLE_KEY'
--     ),
--     timeout_milliseconds := 20000
--   );
--   $$
-- );
-- ---------------------------------------------------------------------------
