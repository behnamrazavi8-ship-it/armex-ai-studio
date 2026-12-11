-- Disposable PostgreSQL stand-ins for the Supabase cron and Vault objects used by the Zharf worker migration.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end;
$$;

create table public.armex_zharf_video_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null,
  provider_job_id text,
  provider_estimated_cost_zharf numeric,
  provider_max_cost_zharf numeric,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.armex_zharf_video_jobs to service_role;

create schema if not exists cron;
create table cron.job (jobid bigserial primary key, jobname text unique);
create or replace function cron.unschedule(bigint) returns boolean language sql as $$ select true $$;
create or replace function cron.schedule(text, text, text) returns bigint
language plpgsql as $$
begin
  insert into cron.job(jobname) values ($1) on conflict (jobname) do update set jobname = excluded.jobname;
  return 1;
end;
$$;

create schema if not exists vault;
create or replace view vault.decrypted_secrets as
  select null::text as name, null::text as decrypted_secret where false;

create schema if not exists net;
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
returns bigint language sql as $$ select 1::bigint $$;
