-- Make FLUX.1 Schnell zero-wallet-cost and dispatch its queue to a Supabase Edge worker.
-- Cloudflare Neurons remain the single daily usage gate; no wallet debit is created.

alter table public.armex_image_generations
  drop constraint if exists armex_image_generations_credits_charged_check;
alter table public.armex_image_generations
  add constraint armex_image_generations_credits_charged_check
  check (credits_charged >= 0);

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
  v_gift_debit bigint := 0;
  v_paid_debit bigint := 0;
begin
  if p_user_id is null or p_request_id is null
     or nullif(btrim(p_prompt), '') is null
     or char_length(p_prompt) > 2048
     or nullif(p_model, '') is null
     or p_credits is null or p_credits < 0 or p_credits > 100000 then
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

  if p_credits > 0 and exists (
    select 1 from public.armex_credit_transactions
    where user_id = p_user_id and idempotency_key = 'image_request:' || p_request_id::text
  ) then
    return jsonb_build_object('success', false, 'code', 'request_id_already_reserved');
  end if;

  if p_credits > 0 and coalesce(v_gift_balance, 0) + coalesce(v_paid_balance, 0) < p_credits then
    return jsonb_build_object('success', false, 'code', 'insufficient_credits');
  end if;

  if p_credits > 0 then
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
  end if;

  insert into public.armex_image_generations (
    user_id, request_id, prompt, model, aspect_ratio, resolution, credits_charged, status
  ) values (
    p_user_id, p_request_id, btrim(p_prompt), p_model, p_aspect_ratio, p_resolution,
    p_credits, 'pending'
  ) returning id into v_job_id;

  insert into public.armex_image_jobs(job_id, user_id, status)
  values (v_job_id, p_user_id, 'queued');

  return jsonb_build_object(
    'success', true, 'duplicate', false, 'job_id', v_job_id, 'status', 'pending',
    'credits_charged', p_credits
  );
end;
$function$;

create or replace function public.armex_claim_image_job(p_worker_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_expired record;
  v_job record;
begin
  if p_worker_id is null then
    raise exception 'Worker ID is required' using errcode = '22023';
  end if;

  for v_expired in
    select j.job_id, j.user_id, g.request_id, g.credits_charged
    from public.armex_image_jobs j
    join public.armex_image_generations g on g.id = j.job_id
    where j.status = 'processing'
      and j.lease_expires_at <= now()
      and j.attempt_count >= j.max_attempts
    for update of j skip locked
  loop
    update public.armex_image_jobs
      set status = 'failed', locked_by = null, lease_expires_at = null,
          last_error_code = 'worker_lease_exhausted', updated_at = now()
      where job_id = v_expired.job_id;

    update public.armex_image_generations
      set status = 'failed', error_code = 'worker_lease_exhausted',
          completed_at = now()
      where id = v_expired.job_id and status <> 'completed';

    if v_expired.credits_charged > 0 then
      perform public.armex_grant_credits(
        v_expired.user_id, v_expired.credits_charged, 'refund',
        'image_refund:' || v_expired.job_id::text,
        'بازگشت اعتبار درخواست تصویر ناموفق',
        jsonb_build_object('job_id', v_expired.job_id, 'request_id', v_expired.request_id, 'reason', 'worker_lease_exhausted')
      );
    end if;
  end loop;

  select j.job_id, j.user_id, j.attempt_count, j.max_attempts
    into v_job
  from public.armex_image_jobs j
  where (
      (j.status = 'queued' and j.available_at <= now())
      or (j.status = 'processing' and j.lease_expires_at <= now() and j.attempt_count < j.max_attempts)
    )
  order by j.available_at, j.created_at
  limit 1
  for update skip locked;

  if not found then
    return null;
  end if;

  update public.armex_image_jobs
    set status = 'processing',
        attempt_count = attempt_count + 1,
        locked_by = p_worker_id,
        lease_expires_at = now() + interval '180 seconds',
        updated_at = now()
    where job_id = v_job.job_id;

  update public.armex_image_generations
    set status = 'processing'
    where id = v_job.job_id;

  return (
    select jsonb_build_object(
      'job_id', g.id,
      'user_id', g.user_id,
      'request_id', g.request_id,
      'prompt', g.prompt,
      'model', g.model,
      'aspect_ratio', g.aspect_ratio,
      'resolution', g.resolution,
      'credits_charged', g.credits_charged,
      'attempt_count', j.attempt_count,
      'max_attempts', j.max_attempts,
      'lease_expires_at', j.lease_expires_at
    )
    from public.armex_image_generations g
    join public.armex_image_jobs j on j.job_id = g.id
    where g.id = v_job.job_id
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

  -- Analytics staleness is temporary; keep the zero-cost job queued until the
  -- account-wide usage sync is healthy again, even after normal retry attempts.
  if coalesce(p_retryable, true)
     and (v_job.attempt_count < v_job.max_attempts or p_error_code = 'cloudflare_analytics_stale') then
    v_delay_seconds := case
      when p_error_code = 'cloudflare_analytics_stale' then 60
      else least(300, 5 * power(2, greatest(v_job.attempt_count - 1, 0))::integer)
    end;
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

  if v_job.credits_charged > 0 then
    select metadata into v_debit_metadata
    from public.armex_credit_transactions
    where user_id = v_job.user_id
      and idempotency_key = 'image_request:' || v_job.request_id::text;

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
  end if;

  return jsonb_build_object('accepted', true, 'status', 'failed', 'refunded', v_job.credits_charged > 0);
end;
$function$;

create table if not exists public.armex_image_generation_worker_auth (
  secret_hash text primary key,
  created_at timestamptz not null default now()
);
alter table public.armex_image_generation_worker_auth enable row level security;
revoke all on public.armex_image_generation_worker_auth from public, anon, authenticated;
grant select on public.armex_image_generation_worker_auth to service_role;

do $$
declare
  v_secret text;
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'lokal_image_generation_worker_secret'
  ) then
    v_secret := encode(gen_random_bytes(48), 'hex');
    insert into public.armex_image_generation_worker_auth(secret_hash)
      values (encode(digest(v_secret, 'sha256'), 'hex'));
    perform vault.create_secret(
      v_secret,
      'lokal_image_generation_worker_secret',
      'Private dispatch credential for the LOKAL AI FLUX.1 Schnell image-generation worker'
    );
  end if;
end;
$$;

create or replace function public.armex_dispatch_image_generation_worker()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, vault, net, pg_temp
as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'lokal_image_generation_worker_secret'
  order by created_at desc
  limit 1;

  if v_secret is null then
    raise warning 'LOKAL image generation worker dispatch secret is unavailable';
    return new;
  end if;

  perform net.http_post(
    url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/armex-api?action=image_generation_worker',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-worker-secret', v_secret
    ),
    body := jsonb_build_object('source', 'queue_insert'),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;
revoke all on function public.armex_dispatch_image_generation_worker() from public, anon, authenticated;

drop trigger if exists armex_image_generation_dispatch_after_insert on public.armex_image_jobs;
create trigger armex_image_generation_dispatch_after_insert
after insert on public.armex_image_jobs
for each row when (new.status = 'queued')
execute function public.armex_dispatch_image_generation_worker();

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'lokal-image-generation-worker-retry'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'lokal-image-generation-worker-retry',
    '* * * * *',
    $command$
      select net.http_post(
        url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/armex-api?action=image_generation_worker',
        headers := jsonb_build_object(
          'content-type', 'application/json',
          'x-worker-secret', (
            select decrypted_secret from vault.decrypted_secrets
            where name = 'lokal_image_generation_worker_secret'
            order by created_at desc limit 1
          )
        ),
        body := '{"source":"retry_sweep"}'::jsonb,
        timeout_milliseconds := 5000
      );
    $command$
  );
end;
$$;
