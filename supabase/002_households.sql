-- Households: several people share one set of expenses, categories, budgets and recurring items.
-- Run once in the Supabase SQL editor, after schema.sql. Safe to run again.
-- Existing data: every user who already has data gets a household named "My household" with their rows in it.

create table if not exists public.households (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default 'My household' check (char_length(name) between 1 and 40),
  join_code   text not null unique default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- A person belongs to at most one household.
create table if not exists public.household_members (
  household_id  uuid not null references public.households(id) on delete cascade,
  user_id       uuid not null unique references auth.users(id) on delete cascade,
  display_name  text not null default '' check (char_length(display_name) <= 40),
  email         text not null default '',
  role          text not null default 'member' check (role in ('owner', 'member')),
  joined_at     timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- The caller's household. Security definer so the policies below can use it without recursion.
create or replace function public.my_household_id() returns uuid
language sql stable security definer set search_path = public as $$
  select household_id from public.household_members where user_id = auth.uid()
$$;

-- Data tables get a household.
alter table public.categories  add column if not exists household_id uuid references public.households(id) on delete cascade;
alter table public.recurring   add column if not exists household_id uuid references public.households(id) on delete cascade;
alter table public.expenses    add column if not exists household_id uuid references public.households(id) on delete cascade;
alter table public.preferences add column if not exists household_id uuid references public.households(id) on delete cascade;

-- Move existing data into a household per user.
do $$
declare u record; h uuid;
begin
  for u in
    select distinct user_id from (
      select user_id from public.categories  where household_id is null union
      select user_id from public.recurring   where household_id is null union
      select user_id from public.expenses    where household_id is null union
      select user_id from public.preferences where household_id is null) x
  loop
    select household_id into h from public.household_members where user_id = u.user_id;
    if h is null then
      insert into public.households (name, created_by) values ('My household', u.user_id) returning id into h;
      insert into public.household_members (household_id, user_id, role, email, display_name)
        select h, id, 'owner', coalesce(email, ''), split_part(coalesce(email, ''), '@', 1) from auth.users where id = u.user_id;
    end if;
    update public.categories  set household_id = h where user_id = u.user_id and household_id is null;
    update public.recurring   set household_id = h where user_id = u.user_id and household_id is null;
    update public.expenses    set household_id = h where user_id = u.user_id and household_id is null;
    update public.preferences set household_id = h where user_id = u.user_id and household_id is null;
  end loop;
end $$;

do $$ declare t text; begin
  foreach t in array array['categories','recurring','expenses','preferences'] loop
    execute format('alter table public.%I alter column household_id set default public.my_household_id()', t);
    execute format('alter table public.%I alter column household_id set not null', t);
  end loop;
end $$;
create index if not exists categories_household on public.categories (household_id);
create index if not exists recurring_household  on public.recurring (household_id);
create index if not exists expenses_household   on public.expenses (household_id, expense_date desc);

-- Settings and budgets are one row per household.
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'preferences_pkey'
             and conrelid = 'public.preferences'::regclass
             and pg_get_constraintdef(oid) like '%(user_id)%') then
    alter table public.preferences drop constraint preferences_pkey;
    alter table public.preferences add primary key (household_id);
  end if;
end $$;

-- Deleting a whole household removes its categories and expenses in one statement, so the category links
-- are checked at the end of the statement (no action) instead of at once (restrict).
alter table public.expenses  drop constraint if exists expenses_category_id_fkey;
alter table public.expenses  add constraint expenses_category_id_fkey foreign key (category_id) references public.categories(id);
alter table public.recurring drop constraint if exists recurring_category_id_fkey;
alter table public.recurring add constraint recurring_category_id_fkey foreign key (category_id) references public.categories(id);

-- Row level security: members reach the rows of their own household only.
do $$ declare t text; begin
  foreach t in array array['categories','recurring','expenses','preferences'] loop
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('drop policy if exists household_rows on public.%I', t);
    execute format('create policy household_rows on public.%I for all to authenticated using (household_id = public.my_household_id()) with check (household_id = public.my_household_id())', t);
  end loop;
end $$;

alter table public.households enable row level security;
drop policy if exists household_read on public.households;
create policy household_read on public.households for select to authenticated using (id = public.my_household_id());
drop policy if exists household_rename on public.households;
create policy household_rename on public.households for update to authenticated
  using (id = public.my_household_id()) with check (id = public.my_household_id());

alter table public.household_members enable row level security;
drop policy if exists members_read on public.household_members;
create policy members_read on public.household_members for select to authenticated using (household_id = public.my_household_id());
drop policy if exists members_own_name on public.household_members;
create policy members_own_name on public.household_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and household_id = public.my_household_id());

-- Creating, joining and leaving go through these functions (members cannot insert or delete rows directly).
create or replace function public.create_household(p_name text, p_display_name text) returns public.households
language plpgsql security definer set search_path = public as $$
declare h public.households;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from household_members where user_id = auth.uid()) then raise exception 'already_in_household'; end if;
  insert into households (name, created_by) values (coalesce(nullif(trim(p_name), ''), 'My household'), auth.uid()) returning * into h;
  insert into household_members (household_id, user_id, role, email, display_name)
    values (h.id, auth.uid(), 'owner', coalesce(auth.jwt() ->> 'email', ''), left(trim(coalesce(p_display_name, '')), 40));
  return h;
end $$;

create or replace function public.join_household(p_code text, p_display_name text) returns public.households
language plpgsql security definer set search_path = public as $$
declare h public.households;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from household_members where user_id = auth.uid()) then raise exception 'already_in_household'; end if;
  select * into h from households where join_code = upper(trim(p_code));
  if h.id is null then raise exception 'invalid_code'; end if;
  insert into household_members (household_id, user_id, role, email, display_name)
    values (h.id, auth.uid(), 'member', coalesce(auth.jwt() ->> 'email', ''), left(trim(coalesce(p_display_name, '')), 40));
  return h;
end $$;

-- Leaving: the last member's leave deletes the household and all its data.
create or replace function public.leave_household() returns text
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select household_id into h from household_members where user_id = auth.uid();
  if h is null then return 'none'; end if;
  delete from household_members where user_id = auth.uid();
  if not exists (select 1 from household_members where household_id = h) then
    delete from households where id = h;
    return 'deleted';
  end if;
  update household_members set role = 'owner'
    where household_id = h and user_id = (select user_id from household_members where household_id = h order by joined_at limit 1)
      and not exists (select 1 from household_members where household_id = h and role = 'owner');
  return 'left';
end $$;

create or replace function public.new_join_code() returns text
language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
begin
  update households set join_code = c where id = public.my_household_id();
  return c;
end $$;

revoke execute on function public.create_household(text, text), public.join_household(text, text),
  public.leave_household(), public.new_join_code(), public.my_household_id() from public, anon;
grant execute on function public.create_household(text, text), public.join_household(text, text),
  public.leave_household(), public.new_join_code(), public.my_household_id() to authenticated;
