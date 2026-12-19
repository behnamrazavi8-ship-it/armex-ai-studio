do $$
declare
  v_user uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_job uuid;
  v_worker uuid;
  v_result jsonb;
  v_claim jsonb;
  v_fail jsonb;
  v_gift bigint;
  v_paid bigint;
  v_credits bigint;
  v_rls boolean;
begin
  insert into auth.users(id) values (v_user);
  insert into public.armex_wallets(user_id, image_gift_balance_toman, balance)
  values (v_user, 20000, 30000);

  v_result := public.armex_enqueue_image_generation(
    v_user, v_request, 'A silver car in a studio', '@cf/black-forest-labs/flux-1-schnell', '1:1', '1K', 0
  );
  if v_result->>'success' is distinct from 'true' or (v_result->>'credits_charged')::bigint is distinct from 0 then
    raise exception 'zero-cost enqueue failed: %', v_result;
  end if;
  v_job := (v_result->>'job_id')::uuid;

  select image_gift_balance_toman, balance into v_gift, v_paid
  from public.armex_wallets where user_id = v_user;
  if v_gift <> 20000 or v_paid <> 30000 then
    raise exception 'zero-cost enqueue changed wallet balances';
  end if;
  if exists (select 1 from public.armex_credit_transactions where user_id = v_user) then
    raise exception 'zero-cost enqueue created a wallet transaction';
  end if;
  select credits_charged into v_credits from public.armex_image_generations where id = v_job;
  if v_credits <> 0 then raise exception 'generation row has non-zero credits_charged'; end if;

  v_result := public.armex_enqueue_image_generation(
    v_user, v_request, 'A duplicate request', '@cf/black-forest-labs/flux-1-schnell', '1:1', '1K', 0
  );
  if v_result->>'duplicate' is distinct from 'true' or (v_result->>'job_id')::uuid is distinct from v_job then
    raise exception 'duplicate request was not recovered idempotently: %', v_result;
  end if;

  begin
    perform public.armex_enqueue_image_generation(
      v_user, gen_random_uuid(), 'Must never be charged', '@cf/black-forest-labs/flux-1-schnell', '1:1', '1K', 5000
    );
    raise exception 'non-zero FLUX wallet charge was accepted';
  exception when sqlstate '22023' then
    null;
  end;

  v_worker := gen_random_uuid();
  v_claim := public.armex_claim_image_job(v_worker);
  if v_claim is null or (v_claim->>'job_id')::uuid is distinct from v_job then raise exception 'zero-cost job was not claimed'; end if;
  v_fail := public.armex_fail_image_job(v_job, v_worker, 'daily_neuron_quota_exceeded', false);
  if v_fail->>'status' is distinct from 'failed' then raise exception 'quota-exhausted job did not fail cleanly: %', v_fail; end if;
  if exists (select 1 from public.armex_credit_transactions where user_id = v_user) then
    raise exception 'zero-cost failed job created a refund transaction';
  end if;
  select image_gift_balance_toman, balance into v_gift, v_paid
  from public.armex_wallets where user_id = v_user;
  if v_gift <> 20000 or v_paid <> 30000 then raise exception 'failed zero-cost job changed wallet'; end if;

  -- Historical paid jobs still receive their original split-bucket refund.
  v_user := gen_random_uuid();
  v_request := gen_random_uuid();
  insert into auth.users(id) values (v_user);
  insert into public.armex_wallets(user_id, image_gift_balance_toman, balance) values (v_user, 0, 0);
  insert into public.armex_image_generations(
    user_id, request_id, prompt, model, aspect_ratio, resolution, credits_charged, status
  ) values (
    v_user, v_request, 'Historical paid image', '@cf/black-forest-labs/flux-1-schnell', '1:1', '1K', 5000, 'pending'
  ) returning id into v_job;
  insert into public.armex_credit_transactions(
    user_id, amount, transaction_type, idempotency_key, description, metadata
  ) values (
    v_user, -5000, 'usage', 'image_request:' || v_request::text, 'Historical image charge',
    jsonb_build_object('image_gift_debited', 5000, 'paid_debited', 0)
  );
  insert into public.armex_image_jobs(job_id, user_id, status) values (v_job, v_user, 'queued');

  v_worker := gen_random_uuid();
  v_claim := public.armex_claim_image_job(v_worker);
  if (v_claim->>'job_id')::uuid <> v_job then raise exception 'historical paid job was not claimed'; end if;
  v_fail := public.armex_fail_image_job(v_job, v_worker, 'provider_error', false);
  if v_fail->>'refunded' is distinct from 'true' then raise exception 'historical paid job refund was not preserved: %', v_fail; end if;
  select image_gift_balance_toman into v_gift from public.armex_wallets where user_id = v_user;
  if v_gift <> 5000 then raise exception 'historical gift refund did not restore original bucket'; end if;
  if not exists (
    select 1 from public.armex_credit_transactions
    where user_id = v_user and idempotency_key = 'image_refund:' || v_job::text and amount = 5000
  ) then raise exception 'historical paid refund transaction missing'; end if;

  -- Stale Analytics must keep zero-cost jobs queued even beyond normal retries.
  v_user := gen_random_uuid();
  v_request := gen_random_uuid();
  insert into auth.users(id) values (v_user);
  insert into public.armex_wallets(user_id) values (v_user);
  v_result := public.armex_enqueue_image_generation(
    v_user, v_request, 'Retry after analytics sync', '@cf/black-forest-labs/flux-1-schnell', '1:1', '1K', 0
  );
  v_job := (v_result->>'job_id')::uuid;
  for i in 1..4 loop
    update public.armex_image_jobs set available_at = now() where job_id = v_job;
    v_worker := gen_random_uuid();
    v_claim := public.armex_claim_image_job(v_worker);
    if (v_claim->>'job_id')::uuid <> v_job then raise exception 'stale job claim % failed', i; end if;
    v_fail := public.armex_fail_image_job(v_job, v_worker, 'cloudflare_analytics_stale', true);
    if v_fail->>'status' is distinct from 'queued' then raise exception 'stale job was not retained in queue: %', v_fail; end if;
  end loop;
  if not exists (
    select 1 from public.armex_image_jobs
    where job_id = v_job and status = 'queued' and attempt_count = 4
  ) then raise exception 'stale analytics job did not survive beyond max attempts'; end if;

  if not exists (select 1 from vault.decrypted_secrets where name = 'lokal_image_generation_worker_secret') then
    raise exception 'worker secret was not created in Vault';
  end if;
  if (select count(*) from public.armex_image_generation_worker_auth) <> 1 then
    raise exception 'worker secret hash table is not initialized';
  end if;
  if not exists (select 1 from cron.job where jobname = 'lokal-image-generation-worker-retry') then
    raise exception 'image generation retry schedule was not created';
  end if;
  if (select count(*) from net.calls) < 3 then
    raise exception 'queue insert did not dispatch the internal worker';
  end if;
  select relrowsecurity into v_rls
  from pg_class where oid = 'public.armex_image_generation_worker_auth'::regclass;
  if not v_rls then raise exception 'worker auth table RLS is disabled'; end if;
  if has_table_privilege('authenticated', 'public.armex_image_generation_worker_auth', 'SELECT') then
    raise exception 'authenticated role can read worker auth hashes';
  end if;
  if not has_table_privilege('service_role', 'public.armex_image_generation_worker_auth', 'SELECT') then
    raise exception 'service_role cannot read worker auth hashes';
  end if;
  if has_function_privilege('anon', 'public.armex_enqueue_image_generation(uuid,uuid,text,text,text,text,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.armex_enqueue_image_generation(uuid,uuid,text,text,text,text,bigint)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.armex_enqueue_image_generation(uuid,uuid,text,text,text,text,bigint)', 'EXECUTE') then
    raise exception 'image enqueue RPC ACL is not service-role-only';
  end if;
  if has_function_privilege('anon', 'public.armex_claim_image_job(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.armex_claim_image_job(uuid)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.armex_claim_image_job(uuid)', 'EXECUTE') then
    raise exception 'image claim RPC ACL is not service-role-only';
  end if;
  if has_function_privilege('anon', 'public.armex_fail_image_job(uuid,uuid,text,boolean)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.armex_fail_image_job(uuid,uuid,text,boolean)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.armex_fail_image_job(uuid,uuid,text,boolean)', 'EXECUTE') then
    raise exception 'image failure RPC ACL is not service-role-only';
  end if;
end;
$$;
