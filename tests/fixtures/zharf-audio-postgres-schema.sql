do $$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema if not exists auth;
create table auth.users(id uuid primary key);
create schema if not exists storage;
create table storage.buckets(
 id text primary key,name text not null,public boolean not null default false,
 file_size_limit bigint,allowed_mime_types text[]
);
create table public.armex_wallets(
 user_id uuid primary key,balance bigint not null default 0,updated_at timestamptz not null default now()
);
create table public.armex_credit_transactions(
 id uuid primary key default gen_random_uuid(),user_id uuid not null,amount bigint not null,
 transaction_type text not null,idempotency_key text not null,description text,metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),unique(user_id,idempotency_key)
);
create or replace function public.armex_debit_credits(p_user_id uuid,p_amount bigint,p_idempotency_key text,p_description text default null,p_metadata jsonb default '{}'::jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_balance bigint;
begin
 insert into public.armex_wallets(user_id) values(p_user_id) on conflict do nothing;
 select balance into v_balance from public.armex_wallets where user_id=p_user_id for update;
 if exists(select 1 from public.armex_credit_transactions where user_id=p_user_id and idempotency_key=p_idempotency_key) then return true; end if;
 if v_balance<p_amount then return false; end if;
 update public.armex_wallets set balance=balance-p_amount,updated_at=now() where user_id=p_user_id;
 insert into public.armex_credit_transactions(user_id,amount,transaction_type,idempotency_key,description,metadata)
 values(p_user_id,-p_amount,'usage',p_idempotency_key,p_description,coalesce(p_metadata,'{}'::jsonb));
 return true;
end $$;
create or replace function public.armex_grant_credits(p_user_id uuid,p_amount bigint,p_type text,p_idempotency_key text,p_description text,p_metadata jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into public.armex_wallets(user_id) values(p_user_id) on conflict do nothing;
 perform 1 from public.armex_wallets where user_id=p_user_id for update;
 if exists(select 1 from public.armex_credit_transactions where user_id=p_user_id and idempotency_key=p_idempotency_key) then return false; end if;
 update public.armex_wallets set balance=balance+p_amount,updated_at=now() where user_id=p_user_id;
 insert into public.armex_credit_transactions(user_id,amount,transaction_type,idempotency_key,description,metadata)
 values(p_user_id,p_amount,p_type,p_idempotency_key,p_description,coalesce(p_metadata,'{}'::jsonb));
 return true;
end $$;
