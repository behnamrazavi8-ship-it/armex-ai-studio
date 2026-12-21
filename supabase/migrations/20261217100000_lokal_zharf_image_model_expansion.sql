-- Additive allowlist expansion for new image-generation models. No existing jobs or balances are modified.
alter table public.armex_zharf_image_jobs
  drop constraint if exists armex_zharf_image_jobs_model_check;
alter table public.armex_zharf_image_jobs
  add constraint armex_zharf_image_jobs_model_check
  check (model in ('gpt-image-2','flux-3-image-klein','recraft-v4-1-flash','seedream-5-0-flash','qwen-image-2-1-turbo','gpt-image-2-5-sunburst','grok-imagine-image-2-0'));

create or replace function public.armex_reserve_zharf_image_job(
  p_user_id uuid,p_request_id uuid,p_model text,p_prompt text,p_parameters jsonb,p_reserved_toman bigint
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_existing public.armex_zharf_image_jobs%rowtype;
 v_gift bigint; v_paid bigint; v_gift_debit bigint; v_paid_debit bigint; v_job public.armex_zharf_image_jobs%rowtype;
begin
 if p_user_id is null or p_request_id is null or p_model not in ('gpt-image-2','flux-3-image-klein','recraft-v4-1-flash','seedream-5-0-flash','qwen-image-2-1-turbo','gpt-image-2-5-sunburst','grok-imagine-image-2-0')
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


