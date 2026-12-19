-- Zharf image generation: isolated jobs, shared image wallet buckets, and safe refunds.
create table if not exists public.armex_zharf_image_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  model text not null check (model in ('gpt-image-2','flux-3-image-klein')),
  prompt text not null check (char_length(prompt) between 1 and 2048),
  parameters jsonb not null default '{}'::jsonb,
  reserved_toman bigint not null check (reserved_toman > 5000),
  image_gift_debited bigint not null default 0 check (image_gift_debited >= 0),
  paid_debited bigint not null default 0 check (paid_debited >= 0),
  status text not null default 'reserved'
    check (status in ('reserved','submitting','submission_unknown','completed','failed')),
  storage_path text,
  mime_type text,
  provider_cost_zharf numeric,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(user_id,request_id),
  unique(storage_path)
);
create index if not exists armex_zharf_image_user_created_idx
  on public.armex_zharf_image_jobs(user_id,created_at desc);
alter table public.armex_zharf_image_jobs enable row level security;
revoke all on public.armex_zharf_image_jobs from public,anon,authenticated;
grant select,insert,update on public.armex_zharf_image_jobs to service_role;

create or replace function public.armex_reserve_zharf_image_job(
  p_user_id uuid,p_request_id uuid,p_model text,p_prompt text,p_parameters jsonb,p_reserved_toman bigint
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_existing public.armex_zharf_image_jobs%rowtype;
 v_gift bigint; v_paid bigint; v_gift_debit bigint; v_paid_debit bigint; v_job public.armex_zharf_image_jobs%rowtype;
begin
 if p_user_id is null or p_request_id is null or p_model not in ('gpt-image-2','flux-3-image-klein')
 or nullif(btrim(p_prompt),'') is null or char_length(p_prompt)>2048
 or p_parameters is null or jsonb_typeof(p_parameters)<>'object'
 or p_reserved_toman is null or p_reserved_toman<=5000 or p_reserved_toman>300000 then
  raise exception 'Invalid Zharf image reservation parameters' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||p_request_id::text,0));
 select * into v_existing from public.armex_zharf_image_jobs where user_id=p_user_id and request_id=p_request_id;
 if found then
  if v_existing.model<>p_model or v_existing.prompt<>btrim(p_prompt)
     or v_existing.parameters<>p_parameters or v_existing.reserved_toman<>p_reserved_toman then
   return jsonb_build_object('success',false,'code','request_id_conflict');
  end if;
  return jsonb_build_object('success',true,'duplicate',true,'job_id',v_existing.id,'status',v_existing.status);
 end if;
 insert into public.armex_wallets(user_id) values(p_user_id) on conflict(user_id) do nothing;
 select image_gift_balance_toman,balance into v_gift,v_paid
 from public.armex_wallets where user_id=p_user_id for update;
 if coalesce(v_gift,0)+coalesce(v_paid,0)<p_reserved_toman then
  return jsonb_build_object('success',false,'code','insufficient_credits');
 end if;
 v_gift_debit:=least(coalesce(v_gift,0),p_reserved_toman);
 v_paid_debit:=p_reserved_toman-v_gift_debit;
 update public.armex_wallets set image_gift_balance_toman=image_gift_balance_toman-v_gift_debit,
  balance=balance-v_paid_debit,updated_at=now() where user_id=p_user_id;
 insert into public.armex_credit_transactions(user_id,amount,transaction_type,idempotency_key,description,metadata)
 values(p_user_id,-p_reserved_toman,'usage','zharf_image_reserve:'||p_request_id::text,
  'تولید تصویر ژرف در LOKAL AI',jsonb_build_object('request_id',p_request_id,'provider','zharf',
  'model',p_model,'image_gift_debited',v_gift_debit,'paid_debited',v_paid_debit,
  'wallet_bucket','image_gift_then_paid','wallet_unit','toman'));
 insert into public.armex_zharf_image_jobs(user_id,request_id,model,prompt,parameters,reserved_toman,image_gift_debited,paid_debited)
 values(p_user_id,p_request_id,p_model,btrim(p_prompt),p_parameters,p_reserved_toman,v_gift_debit,v_paid_debit)
 returning * into v_job;
 return jsonb_build_object('success',true,'duplicate',false,'job_id',v_job.id,'status',v_job.status);
end; $$;

create or replace function public.armex_mark_zharf_image_submission(p_job_id uuid,p_status text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_count integer;
begin
 if p_status not in ('submitting','submission_unknown') then raise exception 'Invalid Zharf image state' using errcode='22023'; end if;
 update public.armex_zharf_image_jobs set status=p_status,error_code=left(p_error_code,80),updated_at=now()
 where id=p_job_id and status in ('reserved','submitting','submission_unknown');
 get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.armex_complete_zharf_image_job(
 p_job_id uuid,p_storage_path text,p_mime_type text,p_provider_cost_zharf numeric default null
) returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_count integer;
begin
 if p_job_id is null or nullif(btrim(p_storage_path),'') is null
 or p_mime_type not in ('image/png','image/jpeg','image/webp')
 or (p_provider_cost_zharf is not null and p_provider_cost_zharf<0) then
  raise exception 'Invalid Zharf image completion parameters' using errcode='22023';
 end if;
 update public.armex_zharf_image_jobs set status='completed',storage_path=p_storage_path,mime_type=p_mime_type,
  provider_cost_zharf=p_provider_cost_zharf,error_code=null,completed_at=now(),updated_at=now()
 where id=p_job_id and status in ('submitting','submission_unknown');
 get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.armex_fail_zharf_image_job(p_job_id uuid,p_error_code text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.armex_zharf_image_jobs%rowtype;
begin
 select * into v_job from public.armex_zharf_image_jobs where id=p_job_id for update;
 if not found or v_job.status in ('completed','failed') then return false; end if;
 if v_job.status='submission_unknown' then return false; end if;
 update public.armex_zharf_image_jobs set status='failed',error_code=left(coalesce(p_error_code,'provider_rejected'),80),
  completed_at=now(),updated_at=now() where id=p_job_id;
 perform public.armex_grant_credits(v_job.user_id,v_job.reserved_toman,'refund',
  'zharf_image_refund:'||v_job.id::text,'بازگشت اعتبار تولید تصویر ناموفق',
  jsonb_build_object('image_gift_debited',v_job.image_gift_debited,'paid_debited',v_job.paid_debited,
   'job_id',v_job.id,'request_id',v_job.request_id,'provider','zharf','model',v_job.model,'wallet_unit','toman'));
 return true;
end; $$;

revoke all on function public.armex_reserve_zharf_image_job(uuid,uuid,text,text,jsonb,bigint) from public,anon,authenticated;
revoke all on function public.armex_mark_zharf_image_submission(uuid,text,text) from public,anon,authenticated;
revoke all on function public.armex_complete_zharf_image_job(uuid,text,text,numeric) from public,anon,authenticated;
revoke all on function public.armex_fail_zharf_image_job(uuid,text) from public,anon,authenticated;
grant execute on function public.armex_reserve_zharf_image_job(uuid,uuid,text,text,jsonb,bigint) to service_role;
grant execute on function public.armex_mark_zharf_image_submission(uuid,text,text) to service_role;
grant execute on function public.armex_complete_zharf_image_job(uuid,text,text,numeric) to service_role;
grant execute on function public.armex_fail_zharf_image_job(uuid,text) to service_role;
