-- Zharf video jobs use the existing paid Toman wallet and remain isolated from Alpha WAN 2.2.
create table if not exists public.armex_zharf_video_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  model text not null,
  prompt text not null,
  parameters jsonb not null default '{}'::jsonb,
  duration_seconds integer not null,
  aspect_ratio text not null,
  resolution text,
  reserved_toman bigint not null check (reserved_toman > 0),
  markup_toman bigint not null default 10000 check (markup_toman = 10000),
  provider_job_id text,
  provider_estimated_cost_zharf numeric,
  provider_max_cost_zharf numeric,
  provider_cost_zharf numeric,
  final_cost_toman bigint,
  status text not null default 'reserved'
    check (status in ('reserved','submitting','submission_unknown','processing','completed','failed','canceled','expired','billing_review')),
  output_storage_path text,
  output_mime_type text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, request_id),
  unique (provider_job_id)
);

create index if not exists armex_zharf_video_jobs_user_created_idx
  on public.armex_zharf_video_jobs(user_id, created_at desc);
create index if not exists armex_zharf_video_jobs_status_idx
  on public.armex_zharf_video_jobs(status, updated_at);

alter table public.armex_zharf_video_jobs enable row level security;
revoke all on public.armex_zharf_video_jobs from public, anon, authenticated;
grant select, insert, update on public.armex_zharf_video_jobs to service_role;

create or replace function public.armex_reserve_zharf_video_job(
  p_user_id uuid,
  p_request_id uuid,
  p_model text,
  p_prompt text,
  p_parameters jsonb,
  p_duration_seconds integer,
  p_aspect_ratio text,
  p_resolution text,
  p_reserved_toman bigint
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_existing public.armex_zharf_video_jobs%rowtype;
  v_debited boolean;
  v_job public.armex_zharf_video_jobs%rowtype;
begin
  if p_user_id is null or p_request_id is null
     or nullif(btrim(p_model), '') is null
     or nullif(btrim(p_prompt), '') is null
     or char_length(p_prompt) > 1800
     or p_parameters is null or jsonb_typeof(p_parameters) <> 'object'
     or p_duration_seconds is null or p_duration_seconds < 1 or p_duration_seconds > 120
     or nullif(btrim(p_aspect_ratio), '') is null
     or p_reserved_toman is null or p_reserved_toman < 10001 then
    raise exception 'Invalid Zharf video reservation parameters' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_request_id::text, 0));
  select * into v_existing from public.armex_zharf_video_jobs
    where user_id=p_user_id and request_id=p_request_id;
  if found then
    if v_existing.model <> p_model or v_existing.prompt <> btrim(p_prompt)
       or v_existing.parameters <> p_parameters
       or v_existing.reserved_toman <> p_reserved_toman then
      return jsonb_build_object('success',false,'code','request_id_conflict');
    end if;
    return jsonb_build_object('success',true,'duplicate',true,'job_id',v_existing.id,
      'status',v_existing.status,'reserved_toman',v_existing.reserved_toman);
  end if;

  v_debited := public.armex_debit_credits(
    p_user_id, p_reserved_toman,
    'zharf_video_reserve:' || p_request_id::text,
    'رزرو اعتبار برای ساخت ویدئو با ژرف',
    jsonb_build_object('request_id',p_request_id,'provider','zharf','model',p_model)
  );
  if not v_debited then
    return jsonb_build_object('success',false,'code','insufficient_credits');
  end if;

  insert into public.armex_zharf_video_jobs(
    user_id,request_id,model,prompt,parameters,duration_seconds,aspect_ratio,resolution,reserved_toman
  ) values (
    p_user_id,p_request_id,btrim(p_model),btrim(p_prompt),p_parameters,
    p_duration_seconds,btrim(p_aspect_ratio),nullif(btrim(coalesce(p_resolution,'')),''),
    p_reserved_toman
  ) returning * into v_job;

  return jsonb_build_object('success',true,'duplicate',false,'job_id',v_job.id,
    'status',v_job.status,'reserved_toman',v_job.reserved_toman);
end;
$$;

create or replace function public.armex_set_zharf_video_provider_job(
  p_job_id uuid,
  p_provider_job_id text,
  p_estimated_cost_zharf numeric,
  p_max_cost_zharf numeric
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_count integer;
begin
  if p_job_id is null or nullif(btrim(p_provider_job_id),'') is null
     or char_length(p_provider_job_id) > 160
     or p_estimated_cost_zharf is null or p_estimated_cost_zharf < 0
     or p_max_cost_zharf is null or p_max_cost_zharf < p_estimated_cost_zharf then
    raise exception 'Invalid Zharf provider job details' using errcode='22023';
  end if;
  update public.armex_zharf_video_jobs
    set provider_job_id=btrim(p_provider_job_id),
        provider_estimated_cost_zharf=p_estimated_cost_zharf,
        provider_max_cost_zharf=p_max_cost_zharf,
        status='processing', updated_at=now()
    where id=p_job_id and status in ('submitting','submission_unknown')
      and provider_job_id is null;
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

create or replace function public.armex_mark_zharf_video_submission(
  p_job_id uuid,
  p_status text,
  p_error_code text default null
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_count integer;
begin
  if p_status not in ('submitting','submission_unknown') then
    raise exception 'Invalid Zharf submission state' using errcode='22023';
  end if;
  update public.armex_zharf_video_jobs
    set status=p_status,error_code=left(p_error_code,80),updated_at=now()
    where id=p_job_id and status in ('reserved','submitting','submission_unknown')
      and provider_job_id is null;
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

create or replace function public.armex_fail_zharf_video_job(
  p_job_id uuid,
  p_terminal_status text,
  p_error_code text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_job public.armex_zharf_video_jobs%rowtype; v_count integer;
begin
  if p_terminal_status not in ('failed','canceled','expired') then
    raise exception 'Invalid terminal Zharf status' using errcode='22023';
  end if;
  select * into v_job from public.armex_zharf_video_jobs
    where id=p_job_id and status not in ('completed','failed','canceled','expired')
    for update;
  if not found then return false; end if;
  update public.armex_zharf_video_jobs
    set status=p_terminal_status,error_code=left(coalesce(p_error_code,p_terminal_status),80),
        updated_at=now(),completed_at=now()
    where id=p_job_id;
  perform public.armex_grant_credits(
    v_job.user_id,v_job.reserved_toman,'refund',
    'zharf_video_refund:'||v_job.id::text,
    'بازگشت اعتبار ویدئوی ناموفق ژرف',
    jsonb_build_object('job_id',v_job.id,'request_id',v_job.request_id,'provider','zharf','model',v_job.model)
  );
  return true;
end;
$$;

create or replace function public.armex_settle_zharf_video_job(
  p_job_id uuid,
  p_provider_cost_zharf numeric,
  p_storage_path text,
  p_mime_type text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.armex_zharf_video_jobs%rowtype;
  v_provider_cost bigint;
  v_final bigint;
  v_delta bigint;
  v_ok boolean;
begin
  if p_job_id is null or p_provider_cost_zharf is null or p_provider_cost_zharf < 0
     or nullif(btrim(p_storage_path),'') is null
     or p_mime_type not in ('video/mp4','video/webm') then
    raise exception 'Invalid Zharf settlement parameters' using errcode='22023';
  end if;
  select * into v_job from public.armex_zharf_video_jobs
    where id=p_job_id for update;
  if not found then return jsonb_build_object('success',false,'code','job_not_found'); end if;
  if v_job.status='completed' then
    return jsonb_build_object('success',true,'duplicate',true,'final_cost_toman',v_job.final_cost_toman);
  end if;
  if v_job.status not in ('processing','submission_unknown') then
    return jsonb_build_object('success',false,'code','invalid_job_state');
  end if;

  v_provider_cost := ceil(p_provider_cost_zharf * 1000)::bigint;
  v_final := v_provider_cost + v_job.markup_toman;
  v_delta := v_final - v_job.reserved_toman;
  if v_delta > 0 then
    v_ok := public.armex_debit_credits(
      v_job.user_id,v_delta,'zharf_video_adjust:'||v_job.id::text,
      'تسویه اختلاف هزینه واقعی ویدئوی ژرف',
      jsonb_build_object('job_id',v_job.id,'provider','zharf','model',v_job.model)
    );
    if not v_ok then
      update public.armex_zharf_video_jobs set status='billing_review',
        provider_cost_zharf=p_provider_cost_zharf,final_cost_toman=v_final,
        output_storage_path=p_storage_path,output_mime_type=p_mime_type,
        error_code='insufficient_balance_for_final_settlement',updated_at=now()
        where id=p_job_id;
      return jsonb_build_object('success',false,'code','billing_review','final_cost_toman',v_final);
    end if;
  elsif v_delta < 0 then
    perform public.armex_grant_credits(
      v_job.user_id,abs(v_delta),'refund',
      'zharf_video_adjust_refund:'||v_job.id::text,
      'بازگشت مازاد رزرو ویدئوی ژرف',
      jsonb_build_object('job_id',v_job.id,'provider','zharf','model',v_job.model)
    );
  end if;

  update public.armex_zharf_video_jobs
    set status='completed',provider_cost_zharf=p_provider_cost_zharf,
        final_cost_toman=v_final,output_storage_path=p_storage_path,
        output_mime_type=p_mime_type,error_code=null,
        completed_at=now(),updated_at=now()
    where id=p_job_id;
  return jsonb_build_object('success',true,'final_cost_toman',v_final);
end;
$$;

revoke all on function public.armex_reserve_zharf_video_job(uuid,uuid,text,text,jsonb,integer,text,text,bigint) from public,anon,authenticated;
revoke all on function public.armex_set_zharf_video_provider_job(uuid,text,numeric,numeric) from public,anon,authenticated;
revoke all on function public.armex_mark_zharf_video_submission(uuid,text,text) from public,anon,authenticated;
revoke all on function public.armex_fail_zharf_video_job(uuid,text,text) from public,anon,authenticated;
revoke all on function public.armex_settle_zharf_video_job(uuid,numeric,text,text) from public,anon,authenticated;
grant execute on function public.armex_reserve_zharf_video_job(uuid,uuid,text,text,jsonb,integer,text,text,bigint) to service_role;
grant execute on function public.armex_set_zharf_video_provider_job(uuid,text,numeric,numeric) to service_role;
grant execute on function public.armex_mark_zharf_video_submission(uuid,text,text) to service_role;
grant execute on function public.armex_fail_zharf_video_job(uuid,text,text) to service_role;
grant execute on function public.armex_settle_zharf_video_job(uuid,numeric,text,text) to service_role;
