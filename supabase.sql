-- Run once in Supabase: SQL editor > New query > paste > Run.
create table if not exists public.golf_docs (
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  path text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, path)
);
alter table public.golf_docs enable row level security;
create policy "own docs" on public.golf_docs for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
