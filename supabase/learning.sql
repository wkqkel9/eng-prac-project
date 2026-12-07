-- Additive schema for settings, verified report candidates, private run logs.
-- Apply after schema.sql. Does not change or delete existing learner records.
begin;
create table if not exists public.learning_documents (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('settings', 'report', 'run', 'interview', 'translation')),
  key text not null check (length(key) between 1 and 100),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, key)
);
alter table public.learning_documents drop constraint if exists learning_documents_kind_check;
alter table public.learning_documents add constraint learning_documents_kind_check
  check (kind in ('settings', 'report', 'run', 'interview', 'translation'));
create index if not exists learning_documents_recent_idx
  on public.learning_documents(user_id, kind, updated_at desc);
alter table public.learning_documents enable row level security;
revoke all on public.learning_documents from anon, authenticated;
grant select, insert, update, delete on public.learning_documents to authenticated;
drop policy if exists "own learning documents" on public.learning_documents;
create policy "own learning documents" on public.learning_documents for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "master reads execution metadata" on public.learning_documents;
-- Set app_metadata.role='master' for the operator account in Supabase Auth.
-- Optionally set MASTER_ACCOUNT_ID on the web service to further restrict the master account.
create policy "master reads execution metadata" on public.learning_documents for select to authenticated
  using (kind = 'run' and (select auth.jwt()->'app_metadata'->>'role') = 'master');

-- An absent override grants member access. Only operators may write overrides.
create table if not exists public.feature_permissions (
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null check (feature in ('reports', 'grammar', 'review', 'ai_practice')),
  allowed boolean not null default true,
  primary key(user_id, feature)
);
alter table public.feature_permissions enable row level security;
revoke all on public.feature_permissions from anon, authenticated;
grant select on public.feature_permissions to authenticated;
drop policy if exists "read own feature permissions" on public.feature_permissions;
create policy "read own feature permissions" on public.feature_permissions for select to authenticated
  using ((select auth.uid()) = user_id);
commit;
