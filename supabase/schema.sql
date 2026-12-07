-- Expense tracker schema. Run once in the Supabase SQL editor (Project > SQL Editor > New query).
-- Every row belongs to one user; row level security lets each user see and change only their own rows.

create table if not exists public.categories (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 30),
  icon        text not null default '📦',
  color       text not null default '#94a3b8',
  sort_order  integer not null default 0,
  archived    boolean not null default false,
  updated_at  timestamptz not null default now()
);

create table if not exists public.recurring (
  id           text primary key,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id  text not null references public.categories(id) on delete restrict,
  amount       numeric(14,2) not null check (amount > 0),
  note         text not null default '',
  freq         text not null check (freq in ('weekly','monthly','yearly')),
  start_date   date not null,
  pay          text not null default '',
  active       boolean not null default true,
  count        integer not null default 0,
  gen          integer not null default 0,
  updated_at   timestamptz not null default now()
);

create table if not exists public.expenses (
  id            text primary key,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  amount        numeric(14,2) not null check (amount > 0),
  category_id   text not null references public.categories(id) on delete restrict,
  expense_date  date not null,
  note          text not null default '',
  pay           text not null default '',
  tags          text[] not null default '{}',
  recurring_id  text,
  sample        boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists expenses_user_date on public.expenses (user_id, expense_date desc);

-- One row per user: settings (currency, theme, week start...) and budgets.
create table if not exists public.preferences (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  settings    jsonb not null default '{}'::jsonb,
  budgets     jsonb not null default '{"overall":0,"cats":{}}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- Keep updated_at current.
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['categories','recurring','expenses','preferences'] loop
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- Row level security: a user reaches only rows with their own user_id.
do $$ declare t text; begin
  foreach t in array array['categories','recurring','expenses','preferences'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
