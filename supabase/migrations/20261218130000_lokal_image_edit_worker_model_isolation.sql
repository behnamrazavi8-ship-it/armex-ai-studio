-- Keep the generic FLUX.2 Klein worker isolated from paid Zharf edit jobs.
-- Zharf jobs share the history table but are owned by the Zharf request handler;
-- the generic worker must never reclaim their expired 10-minute submission lease.
create or replace function public.armex_claim_image_edit_job(p_worker_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare v_job public.armex_image_edit_jobs%rowtype;
begin
  if p_worker_id is null then raise exception 'Worker ID required' using errcode='22023'; end if;

  update public.armex_image_edit_jobs
    set status='failed',locked_by=null,lease_expires_at=null,error_code='worker_lease_exhausted',
        updated_at=now(),completed_at=now()
    where status='processing' and model='@cf/black-forest-labs/flux-2-klein-4b'
      and lease_expires_at <= now() and attempt_count >= max_attempts;

  select * into v_job from public.armex_image_edit_jobs
    where model='@cf/black-forest-labs/flux-2-klein-4b'
      and ((status='queued' and available_at<=now())
       or (status='processing' and lease_expires_at<=now() and attempt_count<max_attempts))
    order by available_at,created_at limit 1 for update skip locked;
  if not found then return null; end if;

  update public.armex_image_edit_jobs set status='processing',attempt_count=attempt_count+1,
    locked_by=p_worker_id,lease_expires_at=now()+interval '180 seconds',updated_at=now()
    where id=v_job.id returning * into v_job;

  return jsonb_build_object('job_id',v_job.id,'user_id',v_job.user_id,'request_id',v_job.request_id,
    'prompt',v_job.prompt,'model',v_job.model,'input_storage_path',v_job.input_storage_path,
    'attempt_count',v_job.attempt_count,'max_attempts',v_job.max_attempts);
end;
$function$;


