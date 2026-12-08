-- Runs after the wallet-toman migration in an isolated disposable PostgreSQL database.
do $test$
declare
  v_user constant uuid := '22222222-2222-4222-8222-222222222222';
  v_referrer constant uuid := '11111111-1111-4111-8111-111111111111';
  v_worker constant uuid := '33333333-3333-4333-8333-333333333333';
  v_gift bigint;
  v_paid bigint;
  v_amount bigint;
  v_result jsonb;
  v_job_id uuid;
  v_ok boolean;
  v_count integer;
  v_profile_credits integer;
  v_default text;
begin
  select image_gift_balance_toman, balance into v_gift, v_paid
  from public.armex_wallets where user_id = v_referrer;
  if v_gift <> 30000 or v_paid <> 0 then
    raise exception 'Legacy wallet conversion failed: gift %, paid %', v_gift, v_paid;
  end if;

  select amount into v_amount from public.armex_credit_transactions
  where user_id = v_referrer and idempotency_key = 'signup_bonus:' || v_referrer::text;
  if v_amount <> 50000 then raise exception 'Legacy ledger was not converted to toman'; end if;

  select credits into v_profile_credits from public.profiles where id = v_referrer;
  if v_profile_credits <> 0 then raise exception 'Legacy profile credits were not cleared'; end if;
  select column_default into v_default
  from information_schema.columns
  where table_schema='public' and table_name='profiles' and column_name='credits';
  if coalesce(v_default,'') not in ('0','0::integer') then
    raise exception 'New profiles must default to zero legacy credits; got %', v_default;
  end if;

  select credits_charged into v_amount from public.armex_image_generations
  where user_id=v_referrer and request_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_amount <> 2000 then raise exception 'Legacy image history was not converted to toman'; end if;

  insert into public.armex_wallets(user_id) values (v_user) on conflict do nothing;
  insert into public.profiles(id) values (v_user) on conflict do nothing;
  insert into public.armex_referrals(referrer_user_id,referred_user_id,referral_code,status)
  values (v_referrer,v_user,'ABCD123456','pending');

  perform public.armex_activate_user(v_user);
  perform public.armex_activate_user(v_user);

  select image_gift_balance_toman into v_gift from public.armex_wallets where user_id=v_user;
  if v_gift <> 50000 then raise exception 'New user did not receive exactly 50,000 toman image gift: %',v_gift; end if;
  select image_gift_balance_toman into v_gift from public.armex_wallets where user_id=v_referrer;
  if v_gift <> 50000 then raise exception 'Referrer did not receive exactly 20,000 toman: %',v_gift; end if;
  select count(*) into v_count from public.armex_credit_transactions
  where user_id=v_user and transaction_type='signup_bonus';
  if v_count <> 1 then raise exception 'Signup gift is not idempotent'; end if;
  select count(*) into v_count from public.armex_credit_transactions
  where user_id=v_referrer and transaction_type='referral_bonus';
  if v_count <> 1 then raise exception 'Referral gift is not idempotent'; end if;
  select status into v_default from public.armex_referrals where referred_user_id=v_user;
  if v_default <> 'rewarded' then raise exception 'Referral was not qualified and rewarded'; end if;

  -- A failed image request must refund the exact gift/paid split.
  update public.armex_wallets
  set image_gift_balance_toman=2000, balance=3000
  where user_id=v_user;

  v_result := public.armex_enqueue_image_generation(
    v_user,
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'split refund test',
    '@cf/black-forest-labs/flux-1-schnell',
    '1:1',
    '1K',
    5000
  );
  if v_result->>'success' <> 'true' then raise exception 'Image debit was not accepted: %',v_result; end if;
  v_job_id := (v_result->>'job_id')::uuid;
  update public.armex_image_jobs
  set status='processing',attempt_count=1,max_attempts=1,locked_by=v_worker,
      lease_expires_at=now()+interval '60 seconds'
  where job_id=v_job_id;

  perform public.armex_fail_image_job(v_job_id,v_worker,'test_failure',false);
  select image_gift_balance_toman,balance into v_gift,v_paid
  from public.armex_wallets where user_id=v_user;
  if v_gift <> 2000 or v_paid <> 3000 then
    raise exception 'Image refund did not restore original split: gift %, paid %',v_gift,v_paid;
  end if;

  -- Video debit can only spend the paid wallet, never image gifts.
  update public.armex_wallets set balance=0 where user_id=v_user;
  v_ok := public.armex_debit_credits(v_user,10000,'test-video-with-gift-only','video debit','{}'::jsonb);
  if v_ok is distinct from false then raise exception 'Video debit incorrectly spent image gifts'; end if;
  perform public.armex_grant_credits(v_user,10000,'payment','test-paid-topup','test top-up','{}'::jsonb);
  v_ok := public.armex_debit_credits(v_user,10000,'test-video-debit','video debit','{}'::jsonb);
  if v_ok is distinct from true then raise exception 'Paid video debit failed'; end if;
  select image_gift_balance_toman,balance into v_gift,v_paid
  from public.armex_wallets where user_id=v_user;
  if v_gift <> 2000 or v_paid <> 0 then
    raise exception 'Video debit consumed the wrong wallet: gift %, paid %',v_gift,v_paid;
  end if;
end;
$test$;
