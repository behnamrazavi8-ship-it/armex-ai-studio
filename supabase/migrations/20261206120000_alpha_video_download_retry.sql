-- Bounded retry for transient Alpha output-download failures.
-- Additive only: the existing table/RLS/ACL and the existing job/refund RPCs remain unchanged.
-- Apply only after the two historical alpha_video_jobs migrations have been reconciled.

alter table public.armex_video_generations
  add column if not exists output_download_attempts integer not null default 0;

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.armex_video_generations'::regclass
      and conname = 'armex_video_generations_output_download_attempts_check'
  ) then
    alter table public.armex_video_generations
      add constraint armex_video_generations_output_download_attempts_check
      check (output_download_attempts between 0 and 3);
  end if;
end;
$migration$;

create or replace function public.armex_retry_video_download(
  p_job_id uuid,
  p_worker_id uuid,
  p_error_code text
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_job public.armex_video_generations%rowtype;
  v_attempt integer;
begin
  if p_worker_id is null then
    raise exception 'Worker ID required' using errcode = '22023';
  end if;

  select *
    into v_job
    from public.armex_video_generations
   where id = p_job_id
     and status = 'processing'
     and locked_by = p_worker_id
   for update;

  if not found then
    return 'stale';
  end if;

  v_attempt := v_job.output_download_attempts + 1;

  if v_attempt < 3 then
    update public.armex_video_generations
       set output_download_attempts = v_attempt,
           next_poll_at = now() + case
             when v_attempt = 1 then interval '5 seconds'
             else interval '15 seconds'
           end,
           error_code = left(coalesce(p_error_code, 'output_download_transient'), 80),
           locked_by = null,
           lease_expires_at = null,
           updated_at = now()
     where id = p_job_id;

    return 'retry_scheduled';
  end if;

  update public.armex_video_generations
     set output_download_attempts = v_attempt,
         status = 'failed',
         error_code = left(coalesce(p_error_code, 'output_download_failed'), 80),
         locked_by = null,
         lease_expires_at = null,
         completed_at = now(),
         updated_at = now()
   where id = p_job_id;

  perform public.armex_grant_credits(
    v_job.user_id,
    v_job.credits_reserved,
    'refund',
    'alpha_video_refund:' || v_job.id::text,
    'بازگشت اعتبار ساخت ویدئوی ناموفق',
    jsonb_build_object(
      'job_id', v_job.id,
      'request_id', v_job.request_id,
      'provider', 'alpha',
      'model', 'video-wan22'
    )
  );

  return 'failed';
end;
$function$;

revoke all on function public.armex_retry_video_download(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.armex_retry_video_download(uuid, uuid, text)
  to service_role;
