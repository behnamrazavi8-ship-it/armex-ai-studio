-- Refund the daily free-edit slot only when a job reaches terminal failure.
-- Retries keep their reservation; a terminal failure refunds exactly once.
-- Branch-only until the user explicitly approves applying this migration to Production.

alter table public.armex_image_edit_jobs
  add column if not exists quota_usage_date date,
  add column if not exists quota_refunded boolean not null default false;

update public.armex_image_edit_jobs
set quota_usage_date = (created_at at time zone 'UTC')::date
where quota_usage_date is null;

alter table public.armex_image_edit_jobs
  alter column quota_usage_date set default ((now() at time zone 'UTC')::date),
  alter column quota_usage_date set not null;

create or replace function public.armex_enqueue_image_edit(
  p_user_id uuid, p_request_id uuid, p_prompt text, p_input_storage_path text
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_existing public.armex_image_edit_jobs%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_used integer;
  v_id uuid;
begin
  if p_user_id is null or p_request_id is null
     or nullif(btrim(p_prompt),'') is null or char_length(p_prompt) > 1600
     or p_input_storage_path is null
     or p_input_storage_path not like p_user_id::text || '/edit/%' then
    raise exception 'Invalid image edit request' using errcode='22023';
  end if;

  select * into v_existing from public.armex_image_edit_jobs
    where user_id=p_user_id and request_id=p_request_id;
  if found then
    return jsonb_build_object('success',true,'duplicate',true,'job_id',v_existing.id,'status',v_existing.status);
  end if;

  insert into public.armex_image_edit_daily_usage(user_id,usage_date,edits_used)
    values(p_user_id,v_today,0)
    on conflict(user_id,usage_date) do nothing;
  select edits_used into v_used from public.armex_image_edit_daily_usage
    where user_id=p_user_id and usage_date=v_today for update;

  select * into v_existing from public.armex_image_edit_jobs
    where user_id=p_user_id and request_id=p_request_id;
  if found then
    return jsonb_build_object('success',true,'duplicate',true,'job_id',v_existing.id,'status',v_existing.status);
  end if;

  if v_used >= 5 then
    return jsonb_build_object('success',false,'code','daily_quota_exceeded','limit',5,'used',v_used);
  end if;

  update public.armex_image_edit_daily_usage
    set edits_used=edits_used+1,updated_at=now()
    where user_id=p_user_id and usage_date=v_today
    returning edits_used into v_used;

  insert into public.armex_image_edit_jobs(
    user_id,request_id,prompt,input_storage_path,quota_usage_date
  ) values(p_user_id,p_request_id,btrim(p_prompt),p_input_storage_path,v_today)
    returning id into v_id;

  return jsonb_build_object('success',true,'duplicate',false,'job_id',v_id,'status','queued','used',v_used,'limit',5);
end;
$function$;

create or replace function public.armex_fail_image_edit_job(
 p_job_id uuid,p_worker_id uuid,p_error_code text,p_retryable boolean default true
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_job public.armex_image_edit_jobs%rowtype;
  v_delay integer;
begin
  select * into v_job from public.armex_image_edit_jobs
   where id=p_job_id and status='processing' and locked_by=p_worker_id and lease_expires_at>now()
   for update;
  if not found then return jsonb_build_object('accepted',false,'code','lease_lost'); end if;

  if coalesce(p_retryable,true) and v_job.attempt_count<v_job.max_attempts then
    v_delay:=least(120,5*power(2,greatest(v_job.attempt_count-1,0))::integer);
    update public.armex_image_edit_jobs set status='queued',available_at=now()+make_interval(secs=>v_delay),
      locked_by=null,lease_expires_at=null,error_code=left(coalesce(p_error_code,'worker_error'),80),updated_at=now()
      where id=p_job_id;
    return jsonb_build_object('accepted',true,'status','queued','retry_after_seconds',v_delay);
  end if;

  update public.armex_image_edit_jobs set status='failed',locked_by=null,lease_expires_at=null,
    error_code=left(coalesce(p_error_code,'worker_error'),80),completed_at=now(),updated_at=now(),
    quota_refunded=true
    where id=p_job_id;

  if not v_job.quota_refunded then
    update public.armex_image_edit_daily_usage
      set edits_used=greatest(0,edits_used-1),updated_at=now()
      where user_id=v_job.user_id and usage_date=v_job.quota_usage_date;
  end if;

  return jsonb_build_object('accepted',true,'status','failed','quota_refunded',not v_job.quota_refunded);
end;
$function$;

revoke all on function public.armex_enqueue_image_edit(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.armex_enqueue_image_edit(uuid,uuid,text,text) to service_role;
revoke all on function public.armex_fail_image_edit_job(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.armex_fail_image_edit_job(uuid,uuid,text,boolean) to service_role;
