-- Paid Zharf image editing uses the existing editor jobs/history and wallet buckets.
-- This migration is additive and is not applied to production by this change.
alter table public.armex_image_edit_jobs
  add column if not exists reserved_toman bigint,
  add column if not exists image_gift_debited bigint not null default 0,
  add column if not exists paid_debited bigint not null default 0;

create or replace function public.armex_enqueue_zharf_image_edit(
  p_user_id uuid,p_request_id uuid,p_prompt text,p_model text,p_input_storage_paths text[],p_reserved_toman bigint
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_existing public.armex_image_edit_jobs%rowtype;
 v_gift bigint; v_paid bigint; v_gift_debit bigint; v_paid_debit bigint; v_job public.armex_image_edit_jobs%rowtype;
 v_path text;
begin
 if p_user_id is null or p_request_id is null or nullif(btrim(p_prompt),'') is null
 or char_length(p_prompt)>1600 or p_model not in (
  'muse-image-edit','seedream-v5-5-edit','grok-imagine-edit','gpt-image-2-5-sunburst-edit','minimax-h3-image-edit'
 ) or p_input_storage_paths is null or cardinality(p_input_storage_paths)<1
 or cardinality(p_input_storage_paths)>3 or p_reserved_toman is null
 or p_reserved_toman<=5000 or p_reserved_toman>100000 then
  raise exception 'Invalid Zharf image edit reservation parameters' using errcode='22023';
 end if;
 foreach v_path in array p_input_storage_paths loop
  if v_path is null or v_path not like p_user_id::text||'/edit/%' then
   raise exception 'Invalid image edit input path' using errcode='22023';
  end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||p_request_id::text,0));
 select * into v_existing from public.armex_image_edit_jobs where user_id=p_user_id and request_id=p_request_id;
 if found then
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
 values(p_user_id,-p_reserved_toman,'usage','zharf_image_edit_reserve:'||p_request_id::text,
  'ویرایش تصویر در LOKAL AI',jsonb_build_object('request_id',p_request_id,'provider','zharf',
  'model',p_model,'image_gift_debited',v_gift_debit,'paid_debited',v_paid_debit,
  'wallet_bucket','image_gift_then_paid','wallet_unit','toman'));
 insert into public.armex_image_edit_jobs(
  user_id,request_id,prompt,model,input_storage_path,input_storage_paths,status,attempt_count,
  locked_by,lease_expires_at,reserved_toman,image_gift_debited,paid_debited
 ) values(
  p_user_id,p_request_id,btrim(p_prompt),p_model,p_input_storage_paths[1],p_input_storage_paths,
  'processing',1,p_request_id,now()+interval '10 minutes',p_reserved_toman,v_gift_debit,v_paid_debit
 ) returning * into v_job;
 return jsonb_build_object('success',true,'duplicate',false,'job_id',v_job.id,'status',v_job.status,
  'credits_charged',p_reserved_toman);
end; $$;

create or replace function public.armex_complete_zharf_image_edit(
 p_job_id uuid,p_request_id uuid,p_output_storage_paths text[]
) returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_user uuid; v_count integer; v_path text;
begin
 select user_id into v_user from public.armex_image_edit_jobs where id=p_job_id;
 if v_user is null or p_output_storage_paths is null or cardinality(p_output_storage_paths)<1
 or cardinality(p_output_storage_paths)>3 then return false; end if;
 foreach v_path in array p_output_storage_paths loop
  if v_path is null or v_path not like v_user::text||'/edit/%' then
   raise exception 'Invalid output path' using errcode='22023';
  end if;
 end loop;
 update public.armex_image_edit_jobs set status='completed',
  output_storage_path=p_output_storage_paths[1],output_storage_paths=p_output_storage_paths,
  locked_by=null,lease_expires_at=null,error_code=null,completed_at=now(),updated_at=now()
 where id=p_job_id and user_id=v_user and request_id=p_request_id and status='processing' and locked_by=p_request_id;
 get diagnostics v_count=row_count; return v_count=1;
end; $$;

create or replace function public.armex_fail_zharf_image_edit(p_job_id uuid,p_request_id uuid,p_error_code text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.armex_image_edit_jobs%rowtype;
begin
 select * into v_job from public.armex_image_edit_jobs
 where id=p_job_id and request_id=p_request_id for update;
 if not found or v_job.status in ('completed','failed') or v_job.status<>'processing' then return false; end if;
 update public.armex_image_edit_jobs set status='failed',locked_by=null,lease_expires_at=null,
  error_code=left(coalesce(p_error_code,'provider_rejected'),80),completed_at=now(),updated_at=now()
 where id=p_job_id;
 perform public.armex_grant_credits(v_job.user_id,v_job.reserved_toman,'refund',
  'zharf_image_edit_refund:'||v_job.id::text,'بازگشت اعتبار ویرایش تصویر ناموفق',
  jsonb_build_object('image_gift_debited',v_job.image_gift_debited,'paid_debited',v_job.paid_debited,
   'job_id',v_job.id,'request_id',v_job.request_id,'provider','zharf','model',v_job.model,'wallet_unit','toman'));
 return true;
end; $$;

revoke all on function public.armex_enqueue_zharf_image_edit(uuid,uuid,text,text,text[],bigint) from public,anon,authenticated;
revoke all on function public.armex_complete_zharf_image_edit(uuid,uuid,text[]) from public,anon,authenticated;
revoke all on function public.armex_fail_zharf_image_edit(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.armex_enqueue_zharf_image_edit(uuid,uuid,text,text,text[],bigint) to service_role;
grant execute on function public.armex_complete_zharf_image_edit(uuid,uuid,text[]) to service_role;
grant execute on function public.armex_fail_zharf_image_edit(uuid,uuid,text) to service_role;
