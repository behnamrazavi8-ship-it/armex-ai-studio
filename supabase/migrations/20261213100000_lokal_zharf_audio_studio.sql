-- Private Zharf audio jobs and isolated wallet settlement.
create table if not exists public.armex_zharf_audio_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  task text not null check (task in ('tts','stt','music','effects')),
  model text not null,
  input_text text,
  parameters jsonb not null default '{}'::jsonb,
  reserved_toman bigint not null check (reserved_toman > 10000),
  markup_toman bigint not null default 10000 check (markup_toman = 10000),
  provider_job_id text unique,
  provider_cost_zharf numeric,
  final_cost_toman bigint,
  status text not null default 'reserved'
    check (status in ('reserved','submitting','submission_unknown','processing','completed','failed','canceled','billing_review')),
  output_storage_path text,
  output_mime_type text,
  transcript_text text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(user_id,request_id)
);
create index if not exists armex_zharf_audio_user_created_idx on public.armex_zharf_audio_jobs(user_id,created_at desc);
create index if not exists armex_zharf_audio_status_idx on public.armex_zharf_audio_jobs(status,updated_at);
alter table public.armex_zharf_audio_jobs enable row level security;
revoke all on public.armex_zharf_audio_jobs from public,anon,authenticated;
grant select,insert,update on public.armex_zharf_audio_jobs to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('lokal-zharf-audio','lokal-zharf-audio',false,52428800,
  array['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/flac','audio/ogg','audio/opus','audio/aac','audio/mp4','audio/webm','audio/pcm','application/octet-stream'])
on conflict(id) do update set public=false,file_size_limit=52428800,
  allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.armex_reserve_zharf_audio_job(
  p_user_id uuid,p_request_id uuid,p_task text,p_model text,p_input_text text,
  p_parameters jsonb,p_reserved_toman bigint
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp as $$
declare v_existing public.armex_zharf_audio_jobs%rowtype; v_job public.armex_zharf_audio_jobs%rowtype; v_debited boolean;
begin
 if p_user_id is null or p_request_id is null or p_task not in ('tts','stt','music','effects')
 or nullif(btrim(p_model),'') is null or p_parameters is null or jsonb_typeof(p_parameters)<>'object'
 or p_reserved_toman is null or p_reserved_toman<10001
 or (p_input_text is not null and char_length(p_input_text)>10000) then
  raise exception 'Invalid Zharf audio reservation parameters' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||p_request_id::text,0));
 select * into v_existing from public.armex_zharf_audio_jobs where user_id=p_user_id and request_id=p_request_id;
 if found then
  if v_existing.task<>p_task or v_existing.model<>p_model or v_existing.input_text is distinct from p_input_text
     or v_existing.parameters<>p_parameters or v_existing.reserved_toman<>p_reserved_toman then
   return jsonb_build_object('success',false,'code','request_id_conflict');
  end if;
  return jsonb_build_object('success',true,'duplicate',true,'job_id',v_existing.id,'status',v_existing.status,'reserved_toman',v_existing.reserved_toman);
 end if;
 if exists(
   select 1 from public.armex_zharf_audio_jobs
   where user_id=p_user_id and provider_job_id is null
     and status in ('submitting','submission_unknown')
     and updated_at>now()-interval '10 minutes'
 ) then
  return jsonb_build_object('success',false,'code','submission_reconciliation_required');
 end if;
 v_debited:=public.armex_debit_credits(p_user_id,p_reserved_toman,'zharf_audio_reserve:'||p_request_id::text,
  'رزرو اعتبار استودیوی صدا',jsonb_build_object('request_id',p_request_id,'provider','zharf','task',p_task,'model',p_model));
 if not v_debited then return jsonb_build_object('success',false,'code','insufficient_credits'); end if;
 insert into public.armex_zharf_audio_jobs(user_id,request_id,task,model,input_text,parameters,reserved_toman)
 values(p_user_id,p_request_id,p_task,btrim(p_model),p_input_text,coalesce(p_parameters,'{}'::jsonb),p_reserved_toman)
 returning * into v_job;
 return jsonb_build_object('success',true,'duplicate',false,'job_id',v_job.id,'status',v_job.status,'reserved_toman',v_job.reserved_toman);
end; $$;

create or replace function public.armex_mark_zharf_audio_submission(p_job_id uuid,p_status text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_count integer;
begin
 if p_status not in ('submitting','submission_unknown') then raise exception 'Invalid audio submission state' using errcode='22023'; end if;
 update public.armex_zharf_audio_jobs set status=p_status,error_code=left(p_error_code,80),updated_at=now()
 where id=p_job_id and status in ('reserved','submitting','submission_unknown') and provider_job_id is null;
 get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.armex_attach_zharf_audio_provider_id(p_job_id uuid,p_provider_job_id text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_count integer;
begin
 if p_job_id is null or nullif(btrim(p_provider_job_id),'') is null or char_length(p_provider_job_id)>160 then
  raise exception 'Invalid provider audio job ID' using errcode='22023';
 end if;
 update public.armex_zharf_audio_jobs set provider_job_id=btrim(p_provider_job_id),status='processing',error_code=null,updated_at=now()
 where id=p_job_id and status in ('submitting','submission_unknown','processing')
 and (provider_job_id is null or provider_job_id=btrim(p_provider_job_id));
 get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.armex_fail_zharf_audio_job(p_job_id uuid,p_terminal_status text,p_error_code text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.armex_zharf_audio_jobs%rowtype;
begin
 if p_terminal_status not in ('failed','canceled') then raise exception 'Invalid audio terminal status' using errcode='22023'; end if;
 select * into v_job from public.armex_zharf_audio_jobs where id=p_job_id and status not in ('completed','failed','canceled') for update;
 if not found then return false; end if;
 update public.armex_zharf_audio_jobs set status=p_terminal_status,error_code=left(coalesce(p_error_code,p_terminal_status),80),updated_at=now(),completed_at=now() where id=p_job_id;
 perform public.armex_grant_credits(v_job.user_id,v_job.reserved_toman,'refund','zharf_audio_refund:'||v_job.id::text,
  'بازگشت اعتبار درخواست صوتی ناموفق',jsonb_build_object('job_id',v_job.id,'request_id',v_job.request_id,'provider','zharf','task',v_job.task,'model',v_job.model));
 return true;
end; $$;

create or replace function public.armex_settle_zharf_audio_job(
 p_job_id uuid,p_provider_cost_zharf numeric,p_storage_path text,p_mime_type text,p_transcript_text text default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.armex_zharf_audio_jobs%rowtype; v_provider bigint; v_final bigint; v_delta bigint; v_ok boolean;
begin
 if p_job_id is null or p_provider_cost_zharf is null or p_provider_cost_zharf<0
 or (p_storage_path is not null and nullif(btrim(p_storage_path),'') is null)
 or (p_mime_type is not null and p_mime_type not like 'audio/%')
 or (p_transcript_text is not null and char_length(p_transcript_text)>100000) then
  raise exception 'Invalid audio settlement parameters' using errcode='22023';
 end if;
 select * into v_job from public.armex_zharf_audio_jobs where id=p_job_id for update;
 if not found then return jsonb_build_object('success',false,'code','job_not_found'); end if;
 if v_job.status='completed' then return jsonb_build_object('success',true,'duplicate',true,'final_cost_toman',v_job.final_cost_toman); end if;
 if v_job.status not in ('processing','submission_unknown','submitting','billing_review') then
  return jsonb_build_object('success',false,'code','invalid_job_state');
 end if;
 v_provider:=ceil(p_provider_cost_zharf*1000)::bigint; v_final:=v_provider+v_job.markup_toman; v_delta:=v_final-v_job.reserved_toman;
 if v_delta>0 then
  v_ok:=public.armex_debit_credits(v_job.user_id,v_delta,'zharf_audio_adjust:'||v_job.id::text,
   'تسویه اختلاف هزینه واقعی تولید صدا',jsonb_build_object('job_id',v_job.id,'provider','zharf','task',v_job.task,'model',v_job.model));
  if not v_ok then
   update public.armex_zharf_audio_jobs set status='billing_review',provider_cost_zharf=p_provider_cost_zharf,
    final_cost_toman=v_final,output_storage_path=p_storage_path,output_mime_type=p_mime_type,
    transcript_text=p_transcript_text,error_code='insufficient_balance_for_final_settlement',updated_at=now() where id=p_job_id;
   return jsonb_build_object('success',false,'code','billing_review','final_cost_toman',v_final);
  end if;
 elsif v_delta<0 then
  perform public.armex_grant_credits(v_job.user_id,abs(v_delta),'refund','zharf_audio_adjust_refund:'||v_job.id::text,
   'بازگشت مازاد رزرو استودیوی صدا',jsonb_build_object('job_id',v_job.id,'provider','zharf','task',v_job.task,'model',v_job.model));
 end if;
 update public.armex_zharf_audio_jobs set status='completed',provider_cost_zharf=p_provider_cost_zharf,
  final_cost_toman=v_final,output_storage_path=p_storage_path,output_mime_type=p_mime_type,
  transcript_text=p_transcript_text,error_code=null,completed_at=now(),updated_at=now() where id=p_job_id;
 return jsonb_build_object('success',true,'final_cost_toman',v_final);
end; $$;

revoke all on function public.armex_reserve_zharf_audio_job(uuid,uuid,text,text,text,jsonb,bigint) from public,anon,authenticated;
revoke all on function public.armex_mark_zharf_audio_submission(uuid,text,text) from public,anon,authenticated;
revoke all on function public.armex_attach_zharf_audio_provider_id(uuid,text) from public,anon,authenticated;
revoke all on function public.armex_fail_zharf_audio_job(uuid,text,text) from public,anon,authenticated;
revoke all on function public.armex_settle_zharf_audio_job(uuid,numeric,text,text,text) from public,anon,authenticated;
grant execute on function public.armex_reserve_zharf_audio_job(uuid,uuid,text,text,text,jsonb,bigint) to service_role;
grant execute on function public.armex_mark_zharf_audio_submission(uuid,text,text) to service_role;
grant execute on function public.armex_attach_zharf_audio_provider_id(uuid,text) to service_role;
grant execute on function public.armex_fail_zharf_audio_job(uuid,text,text) to service_role;
grant execute on function public.armex_settle_zharf_audio_job(uuid,numeric,text,text,text) to service_role;
