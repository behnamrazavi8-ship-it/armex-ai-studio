-- Disposable PostgreSQL fixture for GitHub Actions only.
\set ON_ERROR_STOP on
do $$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema if not exists auth;
create table auth.users (id uuid primary key);
create table public.armex_conversations (
  id uuid primary key,
  user_id uuid not null references auth.users(id),
  updated_at timestamptz,
  model text
);
create table public.armex_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.armex_conversations(id),
  user_id uuid not null references auth.users(id),
  role text not null,
  content text not null,
  model text,
  request_id uuid
);
create table public.armex_chat_attachments (
  id uuid primary key,
  user_id uuid not null references auth.users(id),
  conversation_id uuid not null references public.armex_conversations(id),
  status text not null,
  mime_type text not null,
  storage_path text not null,
  message_id uuid,
  original_filename text,
  size_bytes bigint,
  sha256 text,
  verified_at timestamptz
);
create table public.alpha_test_refunds (
  idempotency_key text primary key,
  user_id uuid not null,
  amount bigint not null,
  transaction_type text not null
);
create or replace function public.armex_debit_credits(
  p_user_id uuid, p_amount bigint, p_idempotency_key text,
  p_description text default null, p_metadata jsonb default '{}'::jsonb
) returns boolean language sql as $$ select true $$;
create or replace function public.armex_grant_credits(
  p_user_id uuid, p_amount bigint, p_type text, p_idempotency_key text,
  p_description text default null, p_metadata jsonb default '{}'::jsonb
) returns boolean language plpgsql as $$
begin
  insert into public.alpha_test_refunds(idempotency_key,user_id,amount,transaction_type)
  values (p_idempotency_key,p_user_id,p_amount,p_type)
  on conflict (idempotency_key) do nothing;
  return found;
end;
$$;
