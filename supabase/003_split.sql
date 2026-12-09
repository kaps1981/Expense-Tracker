-- Split with friends: groups of people (a trip, a flat) who share costs and settle up.
-- Run once in the Supabase SQL editor, after schema.sql and 002_households.sql. Safe to run again.
-- Groups are separate from households: only the people who joined a group can see it.

create table if not exists public.split_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 40),
  emoji       text not null default '👥' check (char_length(emoji) between 1 and 16),
  currency    text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  join_code   text not null unique default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
  simplify    boolean not null default true,
  archived    boolean not null default false,
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- People in a group. user_id stays empty until that person joins with the invite code and picks their name.
create table if not exists public.split_members (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.split_groups(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  user_id     uuid references auth.users(id) on delete set null,
  upi         text not null default '' check (char_length(upi) <= 60),
  left_group  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (group_id, user_id)
);
create index if not exists split_members_user on public.split_members (user_id);

-- Expenses (paid_by paid, split equally among shared_with) and payments (paid_by paid to_member).
-- Amounts are whole paise or cents.
create table if not exists public.split_expenses (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.split_groups(id) on delete cascade,
  kind         text not null default 'expense' check (kind in ('expense', 'payment')),
  note         text not null default '' check (char_length(note) <= 120),
  amount       bigint not null check (amount > 0 and amount < 10000000000000),
  expense_date date not null,
  paid_by      uuid not null references public.split_members(id),
  shared_with  uuid[] not null default '{}',
  to_member    uuid references public.split_members(id),
  method       text not null default '' check (char_length(method) <= 20),
  created_by   uuid references auth.users(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check ((kind = 'expense' and cardinality(shared_with) between 1 and 200 and to_member is null)
      or (kind = 'payment' and to_member is not null and to_member <> paid_by))
);
create index if not exists split_expenses_group on public.split_expenses (group_id, expense_date desc);

-- Is the caller in this group? Security definer so the policies can use it without recursion.
create or replace function public.is_split_member(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from split_members where group_id = g and user_id = auth.uid())
$$;

-- Everyone named in an expense must be in its group; the group of a row never changes.
create or replace function public.split_expense_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.group_id := old.group_id; new.created_by := old.created_by; new.created_at := old.created_at; end if;
  new.updated_at := now();
  if exists (select 1 from unnest(array_append(new.shared_with, new.paid_by) || coalesce(array[new.to_member], '{}')) m(id)
             where m.id is not null and not exists (select 1 from split_members s where s.id = m.id and s.group_id = new.group_id)) then
    raise exception 'member_not_in_group';
  end if;
  return new;
end $$;
drop trigger if exists split_expense_check on public.split_expenses;
create trigger split_expense_check before insert or update on public.split_expenses
  for each row execute function public.split_expense_check();

-- Members cannot set or change who a name belongs to; only join and leave below do that.
create or replace function public.split_member_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.group_id := old.group_id;
    if new.user_id is distinct from old.user_id and coalesce(current_setting('split.claim', true), '') <> 'on' then
      new.user_id := old.user_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists split_member_guard on public.split_members;
create trigger split_member_guard before update on public.split_members
  for each row execute function public.split_member_guard();

create or replace function public.split_group_touch() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); new.created_by := old.created_by; new.created_at := old.created_at; return new; end $$;
drop trigger if exists split_group_touch on public.split_groups;
create trigger split_group_touch before update on public.split_groups
  for each row execute function public.split_group_touch();

-- Row level security: members of a group reach that group's rows only.
alter table public.split_groups enable row level security;
alter table public.split_members enable row level security;
alter table public.split_expenses enable row level security;

drop policy if exists split_groups_read on public.split_groups;
create policy split_groups_read on public.split_groups for select to authenticated using (public.is_split_member(id));
drop policy if exists split_groups_edit on public.split_groups;
create policy split_groups_edit on public.split_groups for update to authenticated
  using (public.is_split_member(id)) with check (public.is_split_member(id));
drop policy if exists split_groups_delete on public.split_groups;
create policy split_groups_delete on public.split_groups for delete to authenticated using (public.is_split_member(id));

drop policy if exists split_members_read on public.split_members;
create policy split_members_read on public.split_members for select to authenticated using (public.is_split_member(group_id));
drop policy if exists split_members_add on public.split_members;
create policy split_members_add on public.split_members for insert to authenticated
  with check (public.is_split_member(group_id) and user_id is null);
drop policy if exists split_members_edit on public.split_members;
create policy split_members_edit on public.split_members for update to authenticated
  using (public.is_split_member(group_id)) with check (public.is_split_member(group_id));
drop policy if exists split_members_remove on public.split_members;
create policy split_members_remove on public.split_members for delete to authenticated
  using (public.is_split_member(group_id) and user_id is null);

drop policy if exists split_expenses_rows on public.split_expenses;
create policy split_expenses_rows on public.split_expenses for all to authenticated
  using (public.is_split_member(group_id)) with check (public.is_split_member(group_id));

-- Create a group with yourself and the names of your friends.
create or replace function public.create_split_group(p_name text, p_emoji text, p_currency text, p_my_name text, p_others text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare g uuid; n text;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  insert into split_groups (name, emoji, currency, created_by)
    values (left(trim(p_name), 40), coalesce(nullif(trim(p_emoji), ''), '👥'), upper(coalesce(nullif(trim(p_currency), ''), 'INR')), auth.uid())
    returning id into g;
  insert into split_members (group_id, name, user_id) values (g, left(coalesce(nullif(trim(p_my_name), ''), 'Me'), 40), auth.uid());
  foreach n in array coalesce(p_others, '{}') loop
    if nullif(trim(n), '') is not null then insert into split_members (group_id, name) values (g, left(trim(n), 40)); end if;
  end loop;
  return g;
end $$;

-- Before joining: the group's name and the names nobody has claimed yet.
create or replace function public.split_group_preview(p_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare g split_groups;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into g from split_groups where join_code = upper(replace(trim(p_code), '-', ''));
  if g.id is null then raise exception 'invalid_code'; end if;
  return json_build_object('id', g.id, 'name', g.name, 'emoji', g.emoji,
    'already', exists (select 1 from split_members where group_id = g.id and user_id = auth.uid()),
    'names', coalesce((select json_agg(json_build_object('id', id, 'name', name) order by created_at)
                       from split_members where group_id = g.id and user_id is null and not left_group), '[]'::json));
end $$;

-- Join: claim one of the listed names (so past balances carry over), or add yourself with a new name.
create or replace function public.join_split_group(p_code text, p_member uuid, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select id into g from split_groups where join_code = upper(replace(trim(p_code), '-', ''));
  if g is null then raise exception 'invalid_code'; end if;
  if exists (select 1 from split_members where group_id = g and user_id = auth.uid()) then return g; end if;
  if p_member is not null then
    perform set_config('split.claim', 'on', true);
    update split_members set user_id = auth.uid(), left_group = false where id = p_member and group_id = g and user_id is null;
    if not found then raise exception 'name_taken'; end if;
  else
    insert into split_members (group_id, name, user_id) values (g, left(coalesce(nullif(trim(p_name), ''), 'Friend'), 40), auth.uid());
  end if;
  return g;
end $$;

-- Leave: your name stays in the group's history; the last person to leave deletes the group.
create or replace function public.leave_split_group(p_group uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_split_member(p_group) then return 'none'; end if;
  perform set_config('split.claim', 'on', true);
  update split_members set user_id = null, left_group = true where group_id = p_group and user_id = auth.uid();
  if not exists (select 1 from split_members where group_id = p_group and user_id is not null) then
    delete from split_groups where id = p_group;
    return 'deleted';
  end if;
  return 'left';
end $$;

revoke execute on function public.create_split_group(text, text, text, text, text[]), public.split_group_preview(text),
  public.join_split_group(text, uuid, text), public.leave_split_group(uuid), public.is_split_member(uuid) from public, anon;
grant execute on function public.create_split_group(text, text, text, text, text[]), public.split_group_preview(text),
  public.join_split_group(text, uuid, text), public.leave_split_group(uuid), public.is_split_member(uuid) to authenticated;
