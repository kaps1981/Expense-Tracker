-- Split with friends: a history nobody can change.
-- Run once in the Supabase SQL Editor, after 003_split.sql. Safe to run again.
--
-- Every add, edit and delete of an expense or payment, every person added, joining, renamed or leaving,
-- and every change to a group is written here by the database itself (triggers), with the row before and
-- after. Group members can read their group's history. Nobody can write, edit or delete it from the app:
-- there is no insert, update or delete policy, and those rights are revoked.
-- A group that ever had an expense can no longer be deleted (archive it instead), so its history stays.

create table if not exists public.split_activity (
  id          bigint generated always as identity primary key,
  group_id    uuid not null,              -- no foreign key: the history outlives the rows it describes
  at          timestamptz not null default now(),
  actor       uuid default auth.uid(),
  actor_name  text not null default '',
  action      text not null,              -- expense_added | expense_edited | expense_deleted
                                          -- member_added | member_joined | member_left | member_edited | member_removed
                                          -- group_created | group_edited
  item_id     uuid,
  before      jsonb,
  after       jsonb,
  names       jsonb                       -- member id -> name in the group at that moment
);
create index if not exists split_activity_group on public.split_activity (group_id, id desc);

alter table public.split_activity enable row level security;
drop policy if exists split_activity_read on public.split_activity;
create policy split_activity_read on public.split_activity for select to authenticated
  using (public.is_split_member(group_id));
revoke all on public.split_activity from anon, authenticated;
grant select on public.split_activity to authenticated;

-- The caller's name in a group (empty when not a member, for example a cascade or the last person leaving).
create or replace function public.split_actor_name(g uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from split_members where group_id = g and user_id = auth.uid() limit 1), '')
$$;

create or replace function public.split_names(g uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(id, name), '{}'::jsonb) from split_members where group_id = g
$$;

create or replace function public.split_log(g uuid, a text, item uuid, b jsonb, n jsonb) returns void
language sql security definer set search_path = public as $$
  insert into split_activity (group_id, actor, actor_name, action, item_id, before, after, names)
  values (g, auth.uid(), split_actor_name(g), a, item, b, n, split_names(g))
$$;
revoke all on function public.split_log(uuid, text, uuid, jsonb, jsonb) from public, anon, authenticated;

-- Expenses and payments.
create or replace function public.split_expense_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb;
begin
  if tg_op = 'INSERT' then
    perform split_log(new.group_id, 'expense_added', new.id, null, to_jsonb(new));
  elsif tg_op = 'UPDATE' then
    o := to_jsonb(old) - 'updated_at'; n := to_jsonb(new) - 'updated_at';
    if o is distinct from n then perform split_log(new.group_id, 'expense_edited', new.id, to_jsonb(old), to_jsonb(new)); end if;
  else
    perform split_log(old.group_id, 'expense_deleted', old.id, to_jsonb(old), null);
  end if;
  return null;
end $$;
drop trigger if exists split_expense_log on public.split_expenses;
create trigger split_expense_log after insert or update or delete on public.split_expenses
  for each row execute function public.split_expense_log();

-- People.
create or replace function public.split_member_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform split_log(new.group_id, case when new.user_id is null then 'member_added' else 'member_joined' end, new.id, null, to_jsonb(new));
  elsif tg_op = 'UPDATE' then
    if old.user_id is null and new.user_id is not null then
      perform split_log(new.group_id, 'member_joined', new.id, to_jsonb(old), to_jsonb(new));
    elsif old.user_id is not null and new.user_id is null then
      perform split_log(new.group_id, 'member_left', new.id, to_jsonb(old), to_jsonb(new));
    elsif (to_jsonb(old) - 'user_id') is distinct from (to_jsonb(new) - 'user_id') then
      perform split_log(new.group_id, 'member_edited', new.id, to_jsonb(old), to_jsonb(new));
    end if;
  else
    perform split_log(old.group_id, 'member_removed', old.id, to_jsonb(old), null);
  end if;
  return null;
end $$;
drop trigger if exists split_member_log on public.split_members;
create trigger split_member_log after insert or update or delete on public.split_members
  for each row execute function public.split_member_log();

-- Groups.
create or replace function public.split_group_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform split_log(new.id, 'group_created', new.id, null, to_jsonb(new));
  elsif (to_jsonb(old) - 'updated_at') is distinct from (to_jsonb(new) - 'updated_at') then
    perform split_log(new.id, 'group_edited', new.id, to_jsonb(old), to_jsonb(new));
  end if;
  return null;
end $$;
drop trigger if exists split_group_log on public.split_groups;
create trigger split_group_log after insert or update on public.split_groups
  for each row execute function public.split_group_log();

-- A group with any expense history cannot be deleted by its members (archive it instead).
-- The last person leaving still removes it: nobody is left to read it.
drop policy if exists split_groups_delete on public.split_groups;
create policy split_groups_delete on public.split_groups for delete to authenticated
  using (public.is_split_member(id)
         and not exists (select 1 from public.split_activity a where a.group_id = split_groups.id and a.action like 'expense%'));

-- Existing groups: start their history from what is there now (only rows not in the history yet).
insert into public.split_activity (group_id, at, actor, actor_name, action, item_id, after, names)
select g.id, g.created_at, g.created_by, '', 'group_created', g.id, to_jsonb(g), public.split_names(g.id)
from public.split_groups g
where not exists (select 1 from public.split_activity a where a.item_id = g.id and a.action = 'group_created');
insert into public.split_activity (group_id, at, actor, actor_name, action, item_id, after, names)
select x.group_id, x.created_at, x.created_by,
       coalesce((select m.name from public.split_members m where m.group_id = x.group_id and m.user_id = x.created_by limit 1), ''),
       'expense_added', x.id, to_jsonb(x), public.split_names(x.group_id)
from public.split_expenses x
where not exists (select 1 from public.split_activity a where a.item_id = x.id);
