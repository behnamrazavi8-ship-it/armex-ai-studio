-- Align Zharf's fixed platform margin with Alpha: actual provider cost + 5,000 toman.
-- Existing completed jobs retain their historical markup for correct audit/settlement.
alter table public.armex_zharf_video_jobs
  alter column markup_toman set default 5000;

alter table public.armex_zharf_video_jobs
  drop constraint if exists armex_zharf_video_jobs_markup_toman_check;

alter table public.armex_zharf_video_jobs
  add constraint armex_zharf_video_jobs_markup_toman_check
  check (markup_toman in (5000, 10000));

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
     or p_reserved_toman is null or p_reserved_toman < 5001 then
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

create or replace function public.armex_increase_zharf_video_reservation(
  p_job_id uuid,
  p_new_reserved_toman bigint
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.armex_zharf_video_jobs%rowtype;
  v_delta bigint;
  v_debited boolean;
begin
  if p_job_id is null or p_new_reserved_toman is null or p_new_reserved_toman < 5001 then
    raise exception 'Invalid Zharf reservation adjustment' using errcode='22023';
  end if;

  select * into v_job
    from public.armex_zharf_video_jobs
    where id=p_job_id
    for update;
  if not found then return false; end if;
  if v_job.reserved_toman >= p_new_reserved_toman then return true; end if;
  if v_job.status not in ('processing','submission_unknown') then return false; end if;

  v_delta := p_new_reserved_toman - v_job.reserved_toman;
  v_debited := public.armex_debit_credits(
    v_job.user_id, v_delta,
    'zharf_video_reserve_adjust:' || v_job.id::text || ':' || p_new_reserved_toman::text,
    'تکمیل رزرو سقف هزینهٔ ویدئوی ژرف',
    jsonb_build_object('job_id',v_job.id,'provider','zharf','model',v_job.model)
  );
  if not v_debited then return false; end if;

  update public.armex_zharf_video_jobs
    set reserved_toman=p_new_reserved_toman,updated_at=now()
    where id=p_job_id;
  return true;
end;
$$;

revoke all on function public.armex_increase_zharf_video_reservation(uuid,bigint) from public,anon,authenticated;
grant execute on function public.armex_increase_zharf_video_reservation(uuid,bigint) to service_role;
