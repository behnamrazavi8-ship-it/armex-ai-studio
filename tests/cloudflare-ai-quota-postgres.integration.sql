\set ON_ERROR_STOP on

do $$
begin
  if has_function_privilege('anon', 'public.armex_reserve_cloudflare_ai_neurons(text,text,text,integer)', 'EXECUTE') then
    raise exception 'anon must not execute Cloudflare quota reservation RPC';
  end if;
  if has_function_privilege('authenticated', 'public.armex_reserve_cloudflare_ai_neurons(text,text,text,integer)', 'EXECUTE') then
    raise exception 'authenticated must not execute Cloudflare quota reservation RPC';
  end if;
  if not has_function_privilege('service_role', 'public.armex_reserve_cloudflare_ai_neurons(text,text,text,integer)', 'EXECUTE') then
    raise exception 'service_role must execute Cloudflare quota reservation RPC';
  end if;
end;
$$;

set role service_role;

do $$
declare
  v_first jsonb;
  v_duplicate jsonb;
  v_settled jsonb;
  v_status jsonb;
  v_exceeded jsonb;
  v_stale jsonb;
  v_id uuid;
  v_updated integer;
  v_today date := (now() at time zone 'utc')::date;
begin
  v_status := public.armex_get_cloudflare_ai_quota();
  if (v_status->>'remaining_neurons')::integer <> 0
     or v_status->>'analytics_status' <> 'pending' then
    raise exception 'quota must fail closed before first daily analytics sync: %', v_status;
  end if;

  perform public.armex_set_cloudflare_ai_analytics_usage(v_today, 0);

  v_first := public.armex_reserve_cloudflare_ai_neurons(
    'cloudflare-quota-integration-test-001', 'test_reservation', '@cf/test/model', 1000
  );
  if (v_first->>'ok')::boolean is distinct from true then
    raise exception 'first reservation failed: %', v_first;
  end if;
  v_id := (v_first->>'reservation_id')::uuid;

  v_duplicate := public.armex_reserve_cloudflare_ai_neurons(
    'cloudflare-quota-integration-test-001', 'test_reservation', '@cf/test/model', 1000
  );
  if (v_duplicate->>'duplicate')::boolean is distinct from true then
    raise exception 'duplicate reservation was not rejected: %', v_duplicate;
  end if;

  v_settled := public.armex_settle_cloudflare_ai_neurons(v_id, 200, 'integration_test');
  if (v_settled->>'ok')::boolean is distinct from true then
    raise exception 'reservation settlement failed: %', v_settled;
  end if;

  perform public.armex_set_cloudflare_ai_analytics_usage(v_today, 5000, 4900, 4800, 1000);
  v_status := public.armex_get_cloudflare_ai_quota();
  if (v_status->>'remaining_neurons')::integer <> 4300
     or (v_status->>'analytics_estimate_neurons')::integer <> 4900
     or (v_status->>'analytics_lower_neurons')::integer <> 4800
     or (v_status->>'analytics_sample_size')::integer <> 1000 then
    raise exception 'analytics/local overlap reconciliation incorrect: %', v_status;
  end if;

  v_exceeded := public.armex_reserve_cloudflare_ai_neurons(
    'cloudflare-quota-integration-test-002', 'test_reservation', '@cf/test/model', 4301
  );
  if (v_exceeded->>'ok')::boolean is distinct from false
     or v_exceeded->>'code' <> 'daily_neuron_quota_exceeded' then
    raise exception 'daily quota exhaustion was not enforced: %', v_exceeded;
  end if;

  update public.lokal_cloudflare_ai_daily_usage
  set analytics_synced_at = now() - interval '31 minutes'
  where usage_date = v_today;
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then raise exception 'stale analytics test row was not updated'; end if;
  v_status := public.armex_get_cloudflare_ai_quota();
  if v_status->>'analytics_status' <> 'stale'
     or (v_status->>'remaining_neurons')::integer <> 0 then
    raise exception 'stale analytics status did not disable available quota: %', v_status;
  end if;
  v_stale := public.armex_reserve_cloudflare_ai_neurons(
    'cloudflare-quota-integration-test-003', 'test_reservation', '@cf/test/model', 1
  );
  if (v_stale->>'ok')::boolean is distinct from false
     or v_stale->>'code' <> 'cloudflare_analytics_stale' then
    raise exception 'stale Cloudflare analytics did not fail closed: %', v_stale;
  end if;
end;
$$;

reset role;
