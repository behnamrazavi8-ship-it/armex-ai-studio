-- Isolated Alpha worker runtime for LOKAL-AI-STAGING.
-- Deliberately separate from the legacy RunPod video table and the app wallet/chat schema.
create table if not exists public.alpha_video_worker_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id uuid not null unique,
  input_storage_path text not null,
  prompt text not null check (char_length(prompt) between 1 and 1800),
  cinematic boolean not null default true,
  status text not null default 'queued' check (status in
    ('queued','submitting','processing','submission_unknown','completed','failed')),
  alpha_generation_id text unique,
  alpha_cost_toman bigint,
  output_download_attempts integer not null default 0
    check (output_download_attempts between 0 and 3),
  provider_status text,
  progress_percent integer check (progress_percent between 0 and 100),
  output_storage_path text,
  output_mime_type text,
  output_size_bytes bigint,
  output_sha256 text,
  error_code text,
  locked_by uuid,
  lease_expires_at timestamptz,
  next_poll_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists alpha_video_worker_queue_idx
  on public.alpha_video_worker_jobs(status,next_poll_at,created_at)
  where status in ('queued','processing');
create index if not exists alpha_video_worker_history_idx
  on public.alpha_video_worker_jobs(user_id,created_at desc);

alter table public.alpha_video_worker_jobs enable row level security;
revoke all on public.alpha_video_worker_jobs from anon,authenticated;
grant all on public.alpha_video_worker_jobs to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
  'lokal-alpha-video-staging',
  'lokal-alpha-video-staging',
  false,
  52428800,
  array['image/jpeg','image/png','image/webp','video/mp4']::text[]
)
on conflict (id) do update set
  name=excluded.name,
  public=false,
  file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.alpha_worker_claim_job(p_worker_id uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_job public.alpha_video_worker_jobs%rowtype;
begin
  if p_worker_id is null then raise exception 'Worker ID required' using errcode='22023'; end if;
  update public.alpha_video_worker_jobs
    set status='submission_unknown',error_code='worker_lease_expired_during_submit',
        locked_by=null,lease_expires_at=null,updated_at=now()
    where status='submitting' and lease_expires_at<=now();
  select * into v_job from public.alpha_video_worker_jobs
    where status in ('queued','processing') and next_poll_at<=now()
      and (lease_expires_at is null or lease_expires_at<=now())
    order by next_poll_at,created_at limit 1 for update skip locked;
  if not found then return null; end if;
  update public.alpha_video_worker_jobs
    set status=case when status='queued' then 'submitting' else status end,
        locked_by=p_worker_id,lease_expires_at=now()+interval '180 seconds',updated_at=now()
    where id=v_job.id returning * into v_job;
  return jsonb_build_object(
    'id',v_job.id,'user_id',v_job.user_id,'input_storage_path',v_job.input_storage_path,
    'prompt',v_job.prompt,'cinematic',v_job.cinematic,'status',v_job.status,
    'alpha_generation_id',v_job.alpha_generation_id,'expires_at',v_job.expires_at
  );
end; $$;

create or replace function public.alpha_worker_submission_result(
  p_job_id uuid,p_worker_id uuid,p_alpha_id text,p_cost_toman bigint
) returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer;
begin
  if nullif(btrim(p_alpha_id),'') is null or char_length(p_alpha_id)>200 then
    raise exception 'Invalid Alpha generation ID' using errcode='22023';
  end if;
  update public.alpha_video_worker_jobs
    set status='processing',alpha_generation_id=p_alpha_id,
        alpha_cost_toman=greatest(coalesce(p_cost_toman,0),0),
        provider_status='processing',next_poll_at=now()+interval '4 seconds',
        locked_by=null,lease_expires_at=null,error_code=null,updated_at=now()
    where id=p_job_id and status='submitting' and locked_by=p_worker_id
      and alpha_generation_id is null;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_submission_unknown(p_job_id uuid,p_worker_id uuid)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer;
begin
  update public.alpha_video_worker_jobs
    set status='submission_unknown',error_code='provider_submission_unknown',
        locked_by=null,lease_expires_at=null,updated_at=now()
    where id=p_job_id and status='submitting' and locked_by=p_worker_id;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_update_progress(
  p_job_id uuid,p_worker_id uuid,p_status text,p_percent integer
) returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer;
begin
  update public.alpha_video_worker_jobs
    set provider_status=left(coalesce(p_status,'processing'),40),
        progress_percent=case when p_percent between 0 and 99 then p_percent else null end,
        next_poll_at=now()+interval '5 seconds',
        locked_by=null,lease_expires_at=null,updated_at=now()
    where id=p_job_id and status='processing' and locked_by=p_worker_id;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_finish_job(
  p_job_id uuid,p_worker_id uuid,p_storage_path text,p_size_bytes bigint,p_sha256 text
) returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer; v_user_id uuid;
begin
  select user_id into v_user_id from public.alpha_video_worker_jobs
    where id=p_job_id and status='processing' and locked_by=p_worker_id for update;
  if not found then return false; end if;
  if p_storage_path is null or p_storage_path<>v_user_id::text||'/video/'||p_job_id::text||'.mp4'
     or p_size_bytes is null or p_size_bytes<=0 or p_size_bytes>52428800
     or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}
    raise exception 'Invalid video output metadata' using errcode='22023';
  end if;
  update public.alpha_video_worker_jobs
    set status='completed',output_storage_path=p_storage_path,output_mime_type='video/mp4',
        output_size_bytes=p_size_bytes,output_sha256=p_sha256,progress_percent=100,
        locked_by=null,lease_expires_at=null,error_code=null,completed_at=now(),updated_at=now()
    where id=p_job_id and locked_by=p_worker_id;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_fail_job(p_job_id uuid,p_worker_id uuid,p_error_code text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer;
begin
  update public.alpha_video_worker_jobs
    set status='failed',error_code=left(coalesce(p_error_code,'provider_failed'),80),
        locked_by=null,lease_expires_at=null,completed_at=now(),updated_at=now()
    where id=p_job_id and status in ('queued','submitting','processing') and locked_by=p_worker_id;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_retry_download(
  p_job_id uuid,p_worker_id uuid,p_error_code text
) returns text language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_job public.alpha_video_worker_jobs%rowtype; v_attempt integer;
begin
  select * into v_job from public.alpha_video_worker_jobs
    where id=p_job_id and status='processing' and locked_by=p_worker_id for update;
  if not found then return 'stale'; end if;
  v_attempt:=v_job.output_download_attempts+1;
  if v_attempt<3 then
    update public.alpha_video_worker_jobs
      set output_download_attempts=v_attempt,
          next_poll_at=now()+case when v_attempt=1 then interval '5 seconds' else interval '15 seconds' end,
          error_code=left(coalesce(p_error_code,'output_download_transient'),80),
          locked_by=null,lease_expires_at=null,updated_at=now()
      where id=p_job_id;
    return 'retry_scheduled';
  end if;
  update public.alpha_video_worker_jobs
    set output_download_attempts=v_attempt,status='failed',
        error_code=left(coalesce(p_error_code,'output_download_failed'),80),
        locked_by=null,lease_expires_at=null,completed_at=now(),updated_at=now()
    where id=p_job_id;
  return 'failed';
end; $$;

revoke all on function public.alpha_worker_claim_job(uuid) from public,anon,authenticated;
revoke all on function public.alpha_worker_submission_result(uuid,uuid,text,bigint) from public,anon,authenticated;
revoke all on function public.alpha_worker_submission_unknown(uuid,uuid) from public,anon,authenticated;
revoke all on function public.alpha_worker_update_progress(uuid,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.alpha_worker_finish_job(uuid,uuid,text,bigint,text) from public,anon,authenticated;
revoke all on function public.alpha_worker_fail_job(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.alpha_worker_retry_download(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.alpha_worker_claim_job(uuid) to service_role;
grant execute on function public.alpha_worker_submission_result(uuid,uuid,text,bigint) to service_role;
grant execute on function public.alpha_worker_submission_unknown(uuid,uuid) to service_role;
grant execute on function public.alpha_worker_update_progress(uuid,uuid,text,integer) to service_role;
grant execute on function public.alpha_worker_finish_job(uuid,uuid,text,bigint,text) to service_role;
grant execute on function public.alpha_worker_fail_job(uuid,uuid,text) to service_role;
grant execute on function public.alpha_worker_retry_download(uuid,uuid,text) to service_role;
 then
    raise exception 'Invalid video output metadata' using errcode='22023';
  end if;
  update public.alpha_video_worker_jobs
    set status='completed',output_storage_path=p_storage_path,output_mime_type='video/mp4',
        output_size_bytes=p_size_bytes,output_sha256=p_sha256,progress_percent=100,
        locked_by=null,lease_expires_at=null,error_code=null,completed_at=now(),updated_at=now()
    where id=p_job_id and locked_by=p_worker_id;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_fail_job(p_job_id uuid,p_worker_id uuid,p_error_code text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer;
begin
  update public.alpha_video_worker_jobs
    set status='failed',error_code=left(coalesce(p_error_code,'provider_failed'),80),
        locked_by=null,lease_expires_at=null,completed_at=now(),updated_at=now()
    where id=p_job_id and status in ('queued','submitting','processing') and locked_by=p_worker_id;
  get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.alpha_worker_retry_download(
  p_job_id uuid,p_worker_id uuid,p_error_code text
) returns text language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_job public.alpha_video_worker_jobs%rowtype; v_attempt integer;
begin
  select * into v_job from public.alpha_video_worker_jobs
    where id=p_job_id and status='processing' and locked_by=p_worker_id for update;
  if not found then return 'stale'; end if;
  v_attempt:=v_job.output_download_attempts+1;
  if v_attempt<3 then
    update public.alpha_video_worker_jobs
      set output_download_attempts=v_attempt,
          next_poll_at=now()+case when v_attempt=1 then interval '5 seconds' else interval '15 seconds' end,
          error_code=left(coalesce(p_error_code,'output_download_transient'),80),
          locked_by=null,lease_expires_at=null,updated_at=now()
      where id=p_job_id;
    return 'retry_scheduled';
  end if;
  update public.alpha_video_worker_jobs
    set output_download_attempts=v_attempt,status='failed',
        error_code=left(coalesce(p_error_code,'output_download_failed'),80),
        locked_by=null,lease_expires_at=null,completed_at=now(),updated_at=now()
    where id=p_job_id;
  return 'failed';
end; $$;

revoke all on function public.alpha_worker_claim_job(uuid) from public,anon,authenticated;
revoke all on function public.alpha_worker_submission_result(uuid,uuid,text,bigint) from public,anon,authenticated;
revoke all on function public.alpha_worker_submission_unknown(uuid,uuid) from public,anon,authenticated;
revoke all on function public.alpha_worker_update_progress(uuid,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.alpha_worker_finish_job(uuid,uuid,text,bigint,text) from public,anon,authenticated;
revoke all on function public.alpha_worker_fail_job(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.alpha_worker_retry_download(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.alpha_worker_claim_job(uuid) to service_role;
grant execute on function public.alpha_worker_submission_result(uuid,uuid,text,bigint) to service_role;
grant execute on function public.alpha_worker_submission_unknown(uuid,uuid) to service_role;
grant execute on function public.alpha_worker_update_progress(uuid,uuid,text,integer) to service_role;
grant execute on function public.alpha_worker_finish_job(uuid,uuid,text,bigint,text) to service_role;
grant execute on function public.alpha_worker_fail_job(uuid,uuid,text) to service_role;
grant execute on function public.alpha_worker_retry_download(uuid,uuid,text) to service_role;
