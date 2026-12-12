-- Zharf background retrieval: lease-based claims prevent concurrent browser/worker downloads.
alter table public.armex_zharf_video_jobs
  add column if not exists worker_lease_token uuid,
  add column if not exists worker_lease_until timestamptz,
  add column if not exists worker_attempts integer not null default 0;

create index if not exists armex_zharf_video_jobs_worker_idx
  on public.armex_zharf_video_jobs(status, worker_lease_until, created_at)
  where status in ('processing', 'submission_unknown') and provider_job_id is not null;

create or replace function public.armex_claim_zharf_video_job(p_worker_token uuid)
returns setof public.armex_zharf_video_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_job public.armex_zharf_video_jobs%rowtype;
begin
  if p_worker_token is null then
    raise exception 'worker token required' using errcode = '22023';
  end if;
  select * into v_job
    from public.armex_zharf_video_jobs
   where status in ('processing', 'submission_unknown')
     and provider_job_id is not null
     and (worker_lease_until is null or worker_lease_until < now())
   order by created_at asc
   for update skip locked
   limit 1;
  if not found then return; end if;
  update public.armex_zharf_video_jobs
     set worker_lease_token = p_worker_token,
         worker_lease_until = now() + interval '180 seconds',
         worker_attempts = worker_attempts + 1,
         updated_at = now()
   where id = v_job.id
   returning * into v_job;
  return next v_job;
end;
$$;

create or replace function public.armex_release_zharf_video_job(
  p_job_id uuid,
  p_worker_token uuid,
  p_retry boolean default true,
  p_error_code text default null
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_count integer;
begin
  update public.armex_zharf_video_jobs
     set worker_lease_token = null,
         worker_lease_until = null,
         error_code = case when p_error_code is null then error_code else left(p_error_code,80) end,
         updated_at = now()
   where id = p_job_id
     and worker_lease_token = p_worker_token
     and status in ('processing', 'submission_unknown', 'billing_review');
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.armex_claim_zharf_video_job(uuid) from public, anon, authenticated;
revoke all on function public.armex_release_zharf_video_job(uuid,uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.armex_claim_zharf_video_job(uuid) to service_role;
grant execute on function public.armex_release_zharf_video_job(uuid,uuid,boolean,text) to service_role;

-- Run one leased Zharf retrieval per minute using the existing authenticated
-- Alpha worker trigger credentials. The worker itself uses the Zharf API key.
do $$
declare v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'zharf-video-worker-every-minute' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  perform cron.schedule(
    'zharf-video-worker-every-minute',
    '* * * * *',
    $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'alpha_video_prod_url') || '/functions/v1/zharf-video-worker',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'alpha_video_prod_anon_jwt'),
          'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'alpha_video_prod_anon_jwt'),
          'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'alpha_video_prod_worker_secret')
        ),
        body := jsonb_build_object('trigger', 'cron', 'requested_at', now()),
        timeout_milliseconds := 90000
      ) as request_id;
    $job$
  );
end;
$$;
