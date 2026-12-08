-- LOKAL AI wallet v2: all balances are Iranian toman.
-- Image gifts/referrals are isolated from the paid wallet used by video.
begin;

alter table public.armex_wallets
  add column if not exists image_gift_balance_toman bigint not null default 0
    check (image_gift_balance_toman >= 0);

-- Convert the remaining legacy credits at 100 toman per credit.
-- Preserve users' already-spent amount; only their actual remaining wallet
-- balance is migrated. The legacy balance becomes the paid wallet and starts
-- at zero because the old balance consisted only of signup/referral credits.
update public.armex_wallets
set image_gift_balance_toman = image_gift_balance_toman + (balance * 100),
    balance = 0,
    updated_at = now()
where balance <> 0;

-- Keep historical ledger and generation amounts in the new toman unit.
update public.armex_credit_transactions
set amount = amount * 100,
    metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'wallet_unit', 'toman',
      'legacy_credit_conversion', 100
    );

update public.armex_image_generations
set credits_charged = credits_charged * 100
where credits_charged > 0;

update public.armex_video_generations
set credits_reserved = credits_reserved * 100
where credits_reserved > 0;

-- Remove the obsolete duplicate profile counter for existing and future users;
-- wallet balances are now read only from armex_wallets.
alter table public.profiles alter column credits set default 0;
update public.profiles set credits = 0 where credits is distinct from 0;

create or replace function public.armex_grant_credits(
  p_user_id uuid,
  p_amount bigint,
  p_type text,
  p_idempotency_key text,
  p_description text default null,
  p_metadata jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_image_gift bigint := 0;
  v_paid bigint := 0;
  v_metadata jsonb := coalesce(p_metadata, '{}'::jsonb);
begin
  if p_user_id is null or p_amount is null or p_amount <= 0
     or nullif(p_idempotency_key, '') is null then
    raise exception 'Invalid wallet grant parameters';
  end if;

  insert into public.armex_wallets(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  perform 1 from public.armex_wallets where user_id = p_user_id for update;

  if exists (
    select 1 from public.armex_credit_transactions
    where user_id = p_user_id and idempotency_key = p_idempotency_key
  ) then
    return false;
  end if;

  if p_type in ('signup_bonus', 'referral_bonus') then
    v_image_gift := p_amount;
    v_metadata := v_metadata || jsonb_build_object('wallet_bucket', 'image_gift');
  elsif p_type = 'refund' and v_metadata ? 'image_gift_debited' then
    v_image_gift := greatest(0, coalesce((v_metadata->>'image_gift_debited')::bigint, 0));
    v_paid := greatest(0, coalesce((v_metadata->>'paid_debited')::bigint, 0));
    if v_image_gift + v_paid <> p_amount then
      raise exception 'Image refund does not match original debit';
    end if;
    v_metadata := v_metadata || jsonb_build_object('wallet_bucket', 'split_refund');
  else
    v_paid := p_amount;
    v_metadata := v_metadata || jsonb_build_object('wallet_bucket', 'paid');
  end if;

  update public.armex_wallets
  set image_gift_balance_toman = image_gift_balance_toman + v_image_gift,
      balance = balance + v_paid,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.armex_credit_transactions(
    user_id, amount, transaction_type, idempotency_key, description, metadata
  ) values (
    p_user_id, p_amount, p_type, p_idempotency_key, p_description,
    v_metadata || jsonb_build_object('wallet_unit', 'toman')
  );

  return true;
end;
$function$;

create or replace function public.armex_debit_credits(
  p_user_id uuid,
  p_amount bigint,
  p_idempotency_key text,
  p_description text default null,
  p_metadata jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_balance bigint;
begin
  if p_user_id is null or p_amount is null or p_amount <= 0
     or nullif(p_idempotency_key, '') is null then
    raise exception 'Invalid wallet debit parameters';
  end if;

  insert into public.armex_wallets(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select balance into v_balance
  from public.armex_wallets
  where user_id = p_user_id
  for update;

  if exists (
    select 1 from public.armex_credit_transactions
    where user_id = p_user_id and idempotency_key = p_idempotency_key
  ) then
    return true;
  end if;

  if v_balance < p_amount then return false; end if;

  update public.armex_wallets
  set balance = balance - p_amount, updated_at = now()
  where user_id = p_user_id;

  insert into public.armex_credit_transactions(
    user_id, amount, transaction_type, idempotency_key, description, metadata
  ) values (
    p_user_id, -p_amount, 'usage', p_idempotency_key, p_description,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'wallet_bucket', 'paid', 'wallet_unit', 'toman'
    )
  );

  return true;
end;
$function$;

create or replace function public.armex_enqueue_image_generation(
  p_user_id uuid,
  p_request_id uuid,
  p_prompt text,
  p_model text,
  p_aspect_ratio text,
  p_resolution text,
  p_credits bigint
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_prior public.armex_image_generations%rowtype;
  v_job_id uuid;
  v_gift_balance bigint;
  v_paid_balance bigint;
  v_gift_debit bigint;
  v_paid_debit bigint;
begin
  if p_user_id is null or p_request_id is null
     or nullif(btrim(p_prompt), '') is null
     or char_length(p_prompt) > 2048
     or nullif(p_model, '') is null
     or p_credits is null or p_credits < 1 or p_credits > 100000 then
    raise exception 'Invalid image job parameters' using errcode = '22023';
  end if;

  insert into public.armex_wallets(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select image_gift_balance_toman, balance
    into v_gift_balance, v_paid_balance
  from public.armex_wallets
  where user_id = p_user_id
  for update;

  select * into v_prior
  from public.armex_image_generations
  where user_id = p_user_id and request_id = p_request_id;

  if found then
    return jsonb_build_object(
      'success', true, 'duplicate', true, 'job_id', v_prior.id, 'status', v_prior.status
    );
  end if;

  if exists (
    select 1 from public.armex_credit_transactions
    where user_id = p_user_id and idempotency_key = 'image_request:' || p_request_id::text
  ) then
    return jsonb_build_object('success', false, 'code', 'request_id_already_reserved');
  end if;

  if coalesce(v_gift_balance, 0) + coalesce(v_paid_balance, 0) < p_credits then
    return jsonb_build_object('success', false, 'code', 'insufficient_credits');
  end if;

  v_gift_debit := least(coalesce(v_gift_balance, 0), p_credits);
  v_paid_debit := p_credits - v_gift_debit;

  update public.armex_wallets
  set image_gift_balance_toman = image_gift_balance_toman - v_gift_debit,
      balance = balance - v_paid_debit,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.armex_credit_transactions(
    user_id, amount, transaction_type, idempotency_key, description, metadata
  ) values (
    p_user_id, -p_credits, 'usage', 'image_request:' || p_request_id::text,
    'تولید تصویر در LOKAL AI',
    jsonb_build_object(
      'request_id', p_request_id,
      'model', p_model,
      'aspect_ratio', p_aspect_ratio,
      'resolution', p_resolution,
      'image_gift_debited', v_gift_debit,
      'paid_debited', v_paid_debit,
      'wallet_bucket', 'image_gift_then_paid',
      'wallet_unit', 'toman'
    )
  );

  insert into public.armex_image_generations (
    user_id, request_id, prompt, model, aspect_ratio, resolution, credits_charged, status
  ) values (
    p_user_id, p_request_id, btrim(p_prompt), p_model, p_aspect_ratio, p_resolution,
    p_credits, 'pending'
  ) returning id into v_job_id;

  insert into public.armex_image_jobs(job_id, user_id, status)
  values (v_job_id, p_user_id, 'queued');

  return jsonb_build_object(
    'success', true, 'duplicate', false, 'job_id', v_job_id, 'status', 'pending'
  );
end;
$function$;

create or replace function public.armex_fail_image_job(
  p_job_id uuid,
  p_worker_id uuid,
  p_error_code text,
  p_retryable boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_job record;
  v_delay_seconds integer;
  v_debit_metadata jsonb;
begin
  select j.job_id, j.user_id, j.attempt_count, j.max_attempts,
         g.request_id, g.credits_charged
    into v_job
  from public.armex_image_jobs j
  join public.armex_image_generations g on g.id = j.job_id
  where j.job_id = p_job_id and j.status = 'processing'
    and j.locked_by = p_worker_id and j.lease_expires_at > now()
  for update of j;

  if not found then
    return jsonb_build_object('accepted', false, 'code', 'lease_lost');
  end if;

  if coalesce(p_retryable, true) and v_job.attempt_count < v_job.max_attempts then
    v_delay_seconds := least(300, 5 * power(2, greatest(v_job.attempt_count - 1, 0))::integer);
    update public.armex_image_jobs
      set status = 'queued', available_at = now() + make_interval(secs => v_delay_seconds),
          locked_by = null, lease_expires_at = null,
          last_error_code = left(coalesce(p_error_code, 'worker_error'), 80),
          updated_at = now()
      where job_id = p_job_id;
    update public.armex_image_generations
      set status = 'pending', error_code = left(coalesce(p_error_code, 'worker_error'), 80)
      where id = p_job_id;
    return jsonb_build_object('accepted', true, 'status', 'queued', 'retry_after_seconds', v_delay_seconds);
  end if;

  update public.armex_image_jobs
    set status = 'failed', locked_by = null, lease_expires_at = null,
        last_error_code = left(coalesce(p_error_code, 'worker_error'), 80),
        updated_at = now()
    where job_id = p_job_id;

  update public.armex_image_generations
    set status = 'failed', error_code = left(coalesce(p_error_code, 'worker_error'), 80),
        completed_at = now()
    where id = p_job_id;

  select metadata into v_debit_metadata
  from public.armex_credit_transactions
  where user_id = v_job.user_id
    and idempotency_key = 'image_request:' || v_job.request_id::text;

  -- Jobs created before this migration used the single legacy balance, which
  -- is migrated into the image-gift bucket. Restore their refunds there.
  if v_debit_metadata is null or not (v_debit_metadata ? 'image_gift_debited') then
    v_debit_metadata := coalesce(v_debit_metadata, '{}'::jsonb) || jsonb_build_object(
      'image_gift_debited', v_job.credits_charged,
      'paid_debited', 0
    );
  end if;

  perform public.armex_grant_credits(
    v_job.user_id, v_job.credits_charged, 'refund',
    'image_refund:' || v_job.job_id::text,
    'بازگشت مبلغ درخواست تصویر ناموفق',
    coalesce(v_debit_metadata, '{}'::jsonb) || jsonb_build_object(
      'job_id', v_job.job_id,
      'request_id', v_job.request_id,
      'reason', coalesce(p_error_code, 'worker_error')
    )
  );

  return jsonb_build_object('accepted', true, 'status', 'failed', 'refunded', true);
end;
$function$;

create or replace function public.armex_activate_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  r record;
begin
  perform public.armex_grant_credits(
    p_user_id,
    50000,
    'signup_bonus',
    'signup_bonus:' || p_user_id::text,
    'هدیه اولیه تولید تصویر',
    jsonb_build_object('eligible_for', 'image_generation', 'wallet_unit', 'toman')
  );

  for r in
    select id, referrer_user_id
    from public.armex_referrals
    where referred_user_id = p_user_id
      and status = 'pending'
    for update
  loop
    update public.armex_referrals
      set status = 'qualified', qualified_at = now()
      where id = r.id;

    if public.armex_grant_credits(
      r.referrer_user_id,
      20000,
      'referral_bonus',
      'referral_bonus:' || r.id::text,
      'پاداش دعوت موفق برای تولید تصویر',
      jsonb_build_object('referral_id', r.id, 'eligible_for', 'image_generation', 'wallet_unit', 'toman')
    ) then
      update public.armex_referrals
        set status = 'rewarded', rewarded_at = now()
        where id = r.id;
    end if;
  end loop;
end;
$function$;

commit;
