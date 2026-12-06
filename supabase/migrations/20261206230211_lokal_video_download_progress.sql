-- Persist honest Alpha output-download progress without changing the existing job status machine.
alter table public.armex_video_generations
  add column if not exists download_stage text,
  add column if not exists download_progress_percent integer;

alter table public.armex_video_generations
  drop constraint if exists armex_video_generations_download_stage_check;
alter table public.armex_video_generations
  add constraint armex_video_generations_download_stage_check
  check (download_stage is null or download_stage in ('downloading','saving','complete'));

alter table public.armex_video_generations
  drop constraint if exists armex_video_generations_download_progress_check;
alter table public.armex_video_generations
  add constraint armex_video_generations_download_progress_check
  check (download_progress_percent is null or download_progress_percent between 0 and 100);

create or replace function public.armex_video_update_download_progress(
  p_job_id uuid,
  p_worker_id uuid,
  p_stage text,
  p_percent integer
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_count integer;
begin
  if p_job_id is null or p_worker_id is null then
    raise exception 'Job and worker IDs are required' using errcode='22023';
  end if;
  if p_stage is not null and p_stage not in ('downloading','saving') then
    raise exception 'Invalid download stage' using errcode='22023';
  end if;
  if p_percent is not null and (p_percent < 0 or p_percent > 100) then
    raise exception 'Invalid download percentage' using errcode='22023';
  end if;
  update public.armex_video_generations
    set download_stage=p_stage,
        download_progress_percent=p_percent,
        lease_expires_at=now()+interval '180 seconds',
        updated_at=now()
    where id=p_job_id and status='processing' and locked_by=p_worker_id;
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

create or replace function public.armex_fail_video_job(
  p_job_id uuid,
  p_worker_id uuid,
  p_error_code text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_job public.armex_video_generations%rowtype;
begin
  if p_worker_id is null then
    raise exception 'Worker ID required' using errcode='22023';
  end if;
  select * into v_job from public.armex_video_generations
    where id=p_job_id and status in ('queued','submitting','processing')
      and locked_by=p_worker_id
    for update;
  if not found then return false; end if;
  update public.armex_video_generations
    set status='failed',
        error_code=left(coalesce(p_error_code,'provider_failed'),80),
        download_stage=null,
        download_progress_percent=null,
        locked_by=null,
        lease_expires_at=null,
        completed_at=now(),
        updated_at=now()
    where id=p_job_id;
  perform public.armex_grant_credits(
    v_job.user_id,v_job.credits_reserved,'refund',
    'alpha_video_refund:'||v_job.id::text,
    'بازگشت اعتبار ساخت ویدئوی ناموفق',
    jsonb_build_object('job_id',v_job.id,'request_id',v_job.request_id,
      'provider','alpha','model','video-wan22')
  );
  return true;
end;
$$;

create or replace function public.armex_finish_video_job(
  p_job_id uuid,
  p_worker_id uuid,
  p_storage_path text,
  p_size_bytes bigint,
  p_sha256 text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_job public.armex_video_generations%rowtype; v_message uuid; v_attachment uuid;
begin
  select * into v_job from public.armex_video_generations
    where id=p_job_id and status='processing' and locked_by=p_worker_id
    for update;
  if not found then return false; end if;
  if p_storage_path is null or p_size_bytes is null or p_sha256 is null
     or p_storage_path <> v_job.user_id::text||'/video/'||v_job.id::text||'.mp4'
     or p_size_bytes <= 0 or p_size_bytes > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid video output metadata' using errcode='22023';
  end if;
  insert into public.armex_messages(conversation_id,user_id,role,content,model)
    values(v_job.conversation_id,v_job.user_id,'assistant',
      'ویدئوی شما با Wan 2.2 آماده شد.','video-wan22')
    returning id into v_message;
  v_attachment := gen_random_uuid();
  insert into public.armex_chat_attachments(
    id,user_id,conversation_id,message_id,storage_path,original_filename,
    mime_type,size_bytes,sha256,status,verified_at
  ) values (
    v_attachment,v_job.user_id,v_job.conversation_id,v_message,p_storage_path,
    'lokal-ai-wan22-video.mp4','video/mp4',p_size_bytes,p_sha256,'ready',now()
  );
  update public.armex_video_generations
    set status='completed',
        output_storage_path=p_storage_path,
        output_mime_type='video/mp4',
        progress_percent=100,
        download_stage='complete',
        download_progress_percent=100,
        completed_at=now(),
        locked_by=null,
        lease_expires_at=null,
        error_code=null,
        updated_at=now()
    where id=p_job_id;
  update public.armex_conversations set updated_at=now()
    where id=v_job.conversation_id and user_id=v_job.user_id;
  return true;
end;
$$;

revoke all on function public.armex_video_update_download_progress(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.armex_video_update_download_progress(uuid,uuid,text,integer) to service_role;
