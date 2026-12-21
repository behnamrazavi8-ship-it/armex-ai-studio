-- Refund the daily free-edit slot only when a job reaches terminal failure.
-- Retries keep their reservation; terminal failures (including exhausted leases)
-- refund exactly once. Branch-only until explicitly approved for Production.

alter table public.armex_image_edit_jobs
  add column if not exists quota_refunded boolean not null default false;

create or replace function public.armex_fail_image_edit_job(
 p_job_id uuid,p_worker_id uuid,p_error_code text,p_retryable boolean default true
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_job public.armex_image_edit_jobs%rowtype;
  v_delay integer;
  v_refund_marked boolean := false;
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
    return jsonb_build_object('accepted',true,'status','queued','retry_after_seconds',v_delay,'quota_refunded',false);
  end if;

  update public.armex_image_edit_jobs set status='failed',locked_by=null,lease_expires_at=null,
    error_code=left(coalesce(p_error_code,'worker_error'),80),completed_at=now(),updated_at=now()
    where id=p_job_id returning * into v_job;

  if not v_job.quota_refunded then
    update public.armex_image_edit_jobs set quota_refunded=true
      where id=p_job_id and quota_refunded=false;
    get diagnostics v_delay = row_count;
    v_refund_marked := v_delay=1;
    if v_refund_marked then
      update public.armex_image_edit_daily_usage
        set edits_used=greatest(0,edits_used-1),updated_at=now()
        where user_id=v_job.user_id
          and usage_date=(v_job.created_at at time zone 'UTC')::date;
    end if;
  end if;

  return jsonb_build_object('accepted',true,'status','failed','quota_refunded',v_refund_marked);
end;
$function$;

create or replace function public.armex_claim_image_edit_job(p_worker_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_job public.armex_image_edit_jobs%rowtype;
  v_failed public.armex_image_edit_jobs%rowtype;
  v_refund_marked boolean;
  v_rows integer;
begin
  if p_worker_id is null then raise exception 'Worker ID required' using errcode='22023'; end if;

  -- Jobs whose final lease expired are terminal failures too. Refund only on
  -- the one-way processing -> failed transition and guard the refund marker.
  for v_failed in
    update public.armex_image_edit_jobs
      set status='failed',locked_by=null,lease_expires_at=null,error_code='worker_lease_exhausted',
          updated_at=now(),completed_at=now()
      where status='processing' and lease_expires_at<=now() and attempt_count>=max_attempts
      returning *
  loop
    if not v_failed.quota_refunded then
      update public.armex_image_edit_jobs set quota_refunded=true
        where id=v_failed.id and quota_refunded=false;
      get diagnostics v_rows = row_count;
      v_refund_marked := v_rows=1;
      if v_refund_marked then
        update public.armex_image_edit_daily_usage
          set edits_used=greatest(0,edits_used-1),updated_at=now()
          where user_id=v_failed.user_id
            and usage_date=(v_failed.created_at at time zone 'UTC')::date;
      end if;
    end if;
  end loop;

  select * into v_job from public.armex_image_edit_jobs
    where ((status='queued' and available_at<=now())
       or (status='processing' and lease_expires_at<=now() and attempt_count<max_attempts))
    order by available_at,created_at limit 1 for update skip locked;
  if not found then return null; end if;

  update public.armex_image_edit_jobs set status='processing',attempt_count=attempt_count+1,
    locked_by=p_worker_id,lease_expires_at=now()+interval '180 seconds',updated_at=now()
    where id=v_job.id returning * into v_job;

  return jsonb_build_object('job_id',v_job.id,'user_id',v_job.user_id,'request_id',v_job.request_id,
    'prompt',v_job.prompt,'model',v_job.model,'input_storage_path',v_job.input_storage_path,
    'input_storage_paths',case
      when coalesce(cardinality(v_job.input_storage_paths),0)>0 then to_jsonb(v_job.input_storage_paths)
      else jsonb_build_array(v_job.input_storage_path)
    end,
    'attempt_count',v_job.attempt_count,'max_attempts',v_job.max_attempts);
end;
$function$;

revoke all on function public.armex_fail_image_edit_job(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.armex_fail_image_edit_job(uuid,uuid,text,boolean) to service_role;
revoke all on function public.armex_claim_image_edit_job(uuid) from public,anon,authenticated;
grant execute on function public.armex_claim_image_edit_job(uuid) to service_role;
