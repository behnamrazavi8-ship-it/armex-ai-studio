create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then execute 'create role anon nologin'; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'create role authenticated nologin'; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then execute 'create role service_role nologin'; end if;
end;
$$;
alter role service_role bypassrls;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key
);

create schema if not exists vault;
create table if not exists vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  decrypted_secret text not null,
  description text,
  created_at timestamptz not null default now()
);
create or replace view vault.decrypted_secrets as
  select name, decrypted_secret, created_at from vault.secrets;
create or replace function vault.create_secret(p_secret text, p_name text, p_description text)
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into vault.secrets(name, decrypted_secret, description)
  values (p_name, p_secret, p_description)
  returning id into v_id;
  return v_id;
end;
$$;

create schema if not exists net;
create table if not exists net.calls (
  call_id bigserial primary key,
  url text not null,
  headers jsonb,
  body jsonb,
  timeout_milliseconds integer
);
create or replace function net.http_post(
  url text,
  headers jsonb,
  body jsonb,
  timeout_milliseconds integer
) returns bigint language plpgsql as $$
declare v_id bigint;
begin
  insert into net.calls(url, headers, body, timeout_milliseconds)
  values (url, headers, body, timeout_milliseconds)
  returning call_id into v_id;
  return v_id;
end;
$$;

create schema if not exists cron;
create table if not exists cron.job (
  jobid bigserial primary key,
  jobname text not null,
  schedule text not null,
  command text not null
);
create or replace function cron.schedule(jobname text, schedule text, command text)
returns bigint language plpgsql as $$
declare v_id bigint;
begin
  insert into cron.job(jobname, schedule, command)
  values (jobname, schedule, command)
  returning jobid into v_id;
  return v_id;
end;
$$;
create or replace function cron.unschedule(job_id bigint)
returns boolean language plpgsql as $$
declare v_count integer;
begin
  delete from cron.job where jobid = job_id;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

create table public.armex_wallets (
  user_id uuid primary key references auth.users(id),
  image_gift_balance_toman bigint not null default 0,
  balance bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table public.armex_credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  amount bigint not null,
  transaction_type text not null,
  idempotency_key text not null,
  description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(user_id, idempotency_key)
);

create or replace function public.armex_grant_credits(
  p_user_id uuid,
  p_amount bigint,
  p_transaction_type text,
  p_idempotency_key text,
  p_description text,
  p_metadata jsonb
) returns boolean language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_gift bigint;
  v_paid bigint;
begin
  if exists (
    select 1 from public.armex_credit_transactions
    where user_id = p_user_id and idempotency_key = p_idempotency_key
  ) then return false; end if;

  if p_transaction_type = 'refund' then
    v_gift := coalesce((p_metadata->>'image_gift_debited')::bigint, 0);
    v_paid := coalesce((p_metadata->>'paid_debited')::bigint, 0);
    update public.armex_wallets
      set image_gift_balance_toman = image_gift_balance_toman + v_gift,
          balance = balance + v_paid,
          updated_at = now()
      where user_id = p_user_id;
  else
    update public.armex_wallets
      set balance = balance + p_amount, updated_at = now()
      where user_id = p_user_id;
  end if;

  insert into public.armex_credit_transactions(
    user_id, amount, transaction_type, idempotency_key, description, metadata
  ) values (
    p_user_id, p_amount, p_transaction_type, p_idempotency_key, p_description, coalesce(p_metadata, '{}'::jsonb)
  );
  return true;
end;
$$;

create table public.armex_image_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  request_id uuid not null,
  prompt text not null check (char_length(prompt) between 1 and 6000),
  model text not null,
  aspect_ratio text not null,
  resolution text not null default '1K',
  status text not null default 'pending' check (status in ('pending','processing','completed','failed')),
  credits_charged bigint not null check (credits_charged > 0),
  actual_cost_usd numeric(12,8),
  storage_path text unique,
  mime_type text,
  error_code text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(user_id, request_id)
);

create table public.armex_image_jobs (
  job_id uuid primary key references public.armex_image_generations(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  status text not null default 'queued' check (status in ('queued','processing','completed','failed')),
  attempt_count integer not null default 0,
  max_attempts integer not null default 3,
  available_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  locked_by uuid,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
