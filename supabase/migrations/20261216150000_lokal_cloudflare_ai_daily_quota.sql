-- Central account-wide Cloudflare Workers AI daily quota.
-- All dates are UTC. The official free allocation is 10,000 Neurons/day.
-- LOKAL reserves a 500-Neuron safety margin for analytics propagation/external account use.
create table if not exists public.lokal_cloudflare_ai_daily_usage (
  usage_date date primary key,
  official_limit_neurons integer not null default 10000 check (official_limit_neurons > 0),
  safety_margin_neurons integer not null default 500 check (safety_margin_neurons >= 0),
  analytics_neurons bigint not null default 0 check (analytics_neurons >= 0),
  analytics_estimate_neurons bigint not null default 0 check (analytics_estimate_neurons >= 0),
  analytics_lower_neurons bigint not null default 0 check (analytics_lower_neurons >= 0),
  analytics_sample_size bigint not null default 0 check (analytics_sample_size >= 0),
  locally_accounted_neurons bigint not null default 0 check (locally_accounted_neurons >= 0),
  reserved_neurons bigint not null default 0 check (reserved_neurons >= 0),
  analytics_synced_at timestamptz,
  analytics_status text not null default 'pending' check (analytics_status in ('pending','ok','error')),
  updated_at timestamptz not null default now()
);

create table if not exists public.lokal_cloudflare_ai_call_reservations (
  id uuid primary key default gen_random_uuid(),
  usage_date date not null,
  reservation_key text not null unique,
  operation text not null,
  model text not null,
  reserved_neurons integer not null check (reserved_neurons > 0),
  actual_neurons integer,
  accounting_source text,
  status text not null default 'reserved' check (status in ('reserved','settled')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

alter table public.lokal_cloudflare_ai_daily_usage add column if not exists analytics_estimate_neurons bigint not null default 0;
alter table public.lokal_cloudflare_ai_daily_usage add column if not exists analytics_lower_neurons bigint not null default 0;
alter table public.lokal_cloudflare_ai_daily_usage add column if not exists analytics_sample_size bigint not null default 0;

create index if not exists lokal_cf_ai_reservations_date_idx
  on public.lokal_cloudflare_ai_call_reservations (usage_date, status);

alter table public.lokal_cloudflare_ai_daily_usage enable row level security;
alter table public.lokal_cloudflare_ai_call_reservations enable row level security;
revoke all on public.lokal_cloudflare_ai_daily_usage from anon, authenticated;
revoke all on public.lokal_cloudflare_ai_call_reservations from anon, authenticated;
grant select, insert, update on public.lokal_cloudflare_ai_daily_usage to service_role;
grant select, insert, update on public.lokal_cloudflare_ai_call_reservations to service_role;

create or replace function public.armex_reserve_cloudflare_ai_neurons(
  p_reservation_key text,
  p_operation text,
  p_model text,
  p_estimated_neurons integer
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_usage public.lokal_cloudflare_ai_daily_usage%rowtype;
  v_existing public.lokal_cloudflare_ai_call_reservations%rowtype;
  v_available bigint;
  v_local_recent bigint := 0;
  v_effective_used bigint := 0;
begin
  if p_reservation_key is null or length(p_reservation_key) < 8 or length(p_reservation_key) > 180
     or p_operation is null or length(p_operation) > 80
     or p_model is null or length(p_model) > 160
     or p_estimated_neurons is null or p_estimated_neurons < 1 or p_estimated_neurons > 10000 then
    raise exception 'invalid_cloudflare_ai_reservation';
  end if;

  perform pg_advisory_xact_lock(hashtext('lokal-cloudflare-ai:' || v_day::text));
  insert into public.lokal_cloudflare_ai_daily_usage (usage_date)
  values (v_day) on conflict (usage_date) do nothing;

  select * into v_existing
  from public.lokal_cloudflare_ai_call_reservations
  where reservation_key = p_reservation_key;
  if found then
    return jsonb_build_object(
      'ok', false, 'duplicate', true, 'reservation_id', v_existing.id,
      'status', v_existing.status, 'reserved_neurons', v_existing.reserved_neurons
    );
  end if;

  select * into v_usage
  from public.lokal_cloudflare_ai_daily_usage
  where usage_date = v_day
  for update;

  if v_usage.analytics_synced_at is null
     or v_usage.analytics_synced_at < now() - interval '30 minutes' then
    return jsonb_build_object(
      'ok', false, 'code', 'cloudflare_analytics_stale',
      'analytics_synced_at', v_usage.analytics_synced_at,
      'resets_at', ((v_day + 1)::timestamp at time zone 'utc')
    );
  end if;

  if v_usage.analytics_synced_at is null then
    v_effective_used := v_usage.locally_accounted_neurons;
  else
    select coalesce(sum(actual_neurons), 0) into v_local_recent
    from public.lokal_cloudflare_ai_call_reservations
    where usage_date = v_day
      and status = 'settled'
      and settled_at > v_usage.analytics_synced_at;
    -- Analytics is the account-wide source of truth. Recent local calls are
    -- temporarily added for up to five minutes to cover analytics propagation lag.
    v_effective_used := v_usage.analytics_neurons + v_local_recent;
  end if;

  v_available := greatest(0,
    v_usage.official_limit_neurons - v_usage.safety_margin_neurons
    - v_effective_used
    - v_usage.reserved_neurons
  );

  if p_estimated_neurons > v_available then
    return jsonb_build_object(
      'ok', false, 'code', 'daily_neuron_quota_exceeded',
      'official_limit_neurons', v_usage.official_limit_neurons,
      'safe_limit_neurons', v_usage.official_limit_neurons - v_usage.safety_margin_neurons,
      'analytics_neurons', v_usage.analytics_neurons,
    'analytics_estimate_neurons', v_usage.analytics_estimate_neurons,
    'analytics_lower_neurons', v_usage.analytics_lower_neurons,
    'analytics_sample_size', v_usage.analytics_sample_size,
      'locally_accounted_neurons', v_effective_used - case when v_usage.analytics_synced_at is null then 0 else v_usage.analytics_neurons end,
      'reserved_neurons', v_usage.reserved_neurons,
      'remaining_neurons', v_available,
      'resets_at', ((v_day + 1)::timestamp at time zone 'utc')
    );
  end if;

  insert into public.lokal_cloudflare_ai_call_reservations
    (usage_date, reservation_key, operation, model, reserved_neurons)
  values (v_day, p_reservation_key, p_operation, p_model, p_estimated_neurons)
  returning * into v_existing;

  update public.lokal_cloudflare_ai_daily_usage
  set reserved_neurons = reserved_neurons + p_estimated_neurons, updated_at = now()
  where usage_date = v_day;

  return jsonb_build_object(
    'ok', true, 'reservation_id', v_existing.id,
    'reserved_neurons', p_estimated_neurons, 'remaining_neurons', v_available - p_estimated_neurons,
    'usage_date', v_day
  );
end;
$$;

create or replace function public.armex_settle_cloudflare_ai_neurons(
  p_reservation_id uuid,
  p_actual_neurons integer,
  p_accounting_source text default 'conservative_reservation'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_call public.lokal_cloudflare_ai_call_reservations%rowtype;
  v_actual integer;
begin
  select * into v_call
  from public.lokal_cloudflare_ai_call_reservations
  where id = p_reservation_id
  for update;
  if not found then raise exception 'cloudflare_ai_reservation_not_found'; end if;
  if v_call.status = 'settled' then
    return jsonb_build_object('ok', true, 'duplicate', true, 'actual_neurons', v_call.actual_neurons);
  end if;

  -- Missing provider usage metadata is deliberately charged at the full
  -- conservative reservation; failed calls do not automatically refund quota.
  v_actual := case
    when p_actual_neurons is null then v_call.reserved_neurons
    else greatest(0, least(p_actual_neurons, 10000000))
  end;

  update public.lokal_cloudflare_ai_call_reservations
  set status = 'settled', actual_neurons = v_actual,
      accounting_source = coalesce(nullif(left(p_accounting_source, 80), ''), 'unknown'),
      settled_at = now()
  where id = p_reservation_id;

  update public.lokal_cloudflare_ai_daily_usage
  set reserved_neurons = greatest(0, reserved_neurons - v_call.reserved_neurons),
      locally_accounted_neurons = locally_accounted_neurons + v_actual,
      updated_at = now()
  where usage_date = v_call.usage_date;

  return jsonb_build_object('ok', true, 'actual_neurons', v_actual, 'reserved_neurons', v_call.reserved_neurons);
end;
$$;

drop function if exists public.armex_set_cloudflare_ai_analytics_usage(date,bigint);
drop function if exists public.armex_set_cloudflare_ai_analytics_usage(date,bigint,bigint,bigint,bigint,timestamptz);

create or replace function public.armex_set_cloudflare_ai_analytics_usage(
  p_usage_date date,
  p_analytics_neurons bigint,
  p_estimate_neurons bigint default null,
  p_lower_neurons bigint default null,
  p_sample_size bigint default 0,
  p_analytics_through_at timestamptz default now()
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_usage_date is null or p_analytics_neurons is null or p_analytics_neurons < 0
     or p_analytics_through_at is null or p_analytics_through_at > now()
     or coalesce(p_estimate_neurons, p_analytics_neurons) < 0
     or coalesce(p_lower_neurons, p_analytics_neurons) < 0
     or coalesce(p_lower_neurons, p_analytics_neurons) > coalesce(p_estimate_neurons, p_analytics_neurons)
     or coalesce(p_estimate_neurons, p_analytics_neurons) > p_analytics_neurons
     or coalesce(p_sample_size, 0) < 0 then
    raise exception 'invalid_cloudflare_ai_analytics_usage';
  end if;
  insert into public.lokal_cloudflare_ai_daily_usage
    (usage_date, analytics_neurons, analytics_estimate_neurons, analytics_lower_neurons,
     analytics_sample_size, analytics_synced_at, analytics_status)
  values (p_usage_date, p_analytics_neurons, coalesce(p_estimate_neurons, p_analytics_neurons),
    coalesce(p_lower_neurons, p_analytics_neurons), coalesce(p_sample_size, 0), p_analytics_through_at, 'ok')
  on conflict (usage_date) do update
    set analytics_neurons = excluded.analytics_neurons,
        analytics_estimate_neurons = excluded.analytics_estimate_neurons,
        analytics_lower_neurons = excluded.analytics_lower_neurons,
        analytics_sample_size = excluded.analytics_sample_size,
        locally_accounted_neurons = 0,
        analytics_synced_at = excluded.analytics_synced_at,
        analytics_status = 'ok',
        updated_at = now();
  return true;
end;
$$;

create or replace function public.armex_get_cloudflare_ai_quota()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_usage public.lokal_cloudflare_ai_daily_usage%rowtype;
  v_local_recent bigint := 0;
  v_effective_used bigint := 0;
begin
  select * into v_usage
  from public.lokal_cloudflare_ai_daily_usage
  where usage_date = v_day;

  if not found then
    return jsonb_build_object(
      'usage_date', v_day, 'official_limit_neurons', 10000,
      'safe_limit_neurons', 9500, 'analytics_neurons', 0,
      'locally_accounted_neurons', 0, 'reserved_neurons', 0,
      'effective_used_neurons', 0, 'remaining_neurons', 0,
      'analytics_synced_at', null, 'analytics_status', 'pending',
      'analytics_stale', true,
      'resets_at', ((v_day + 1)::timestamp at time zone 'utc')
    );
  end if;

  if v_usage.analytics_synced_at is null then
    v_effective_used := v_usage.locally_accounted_neurons;
    v_local_recent := v_usage.locally_accounted_neurons;
  else
    select coalesce(sum(actual_neurons), 0) into v_local_recent
    from public.lokal_cloudflare_ai_call_reservations
    where usage_date = v_day
      and status = 'settled'
      and settled_at > v_usage.analytics_synced_at;
    v_effective_used := v_usage.analytics_neurons + v_local_recent;
  end if;

  return jsonb_build_object(
    'usage_date', v_day,
    'official_limit_neurons', v_usage.official_limit_neurons,
    'safe_limit_neurons', v_usage.official_limit_neurons - v_usage.safety_margin_neurons,
    'analytics_neurons', v_usage.analytics_neurons,
    'analytics_estimate_neurons', v_usage.analytics_estimate_neurons,
    'analytics_lower_neurons', v_usage.analytics_lower_neurons,
    'analytics_sample_size', v_usage.analytics_sample_size,
    'locally_accounted_neurons', v_local_recent,
    'reserved_neurons', v_usage.reserved_neurons,
    'effective_used_neurons', v_effective_used + v_usage.reserved_neurons,
    'remaining_neurons', case
      when v_usage.analytics_synced_at is null or v_usage.analytics_synced_at < now() - interval '30 minutes' then 0
      else greatest(0, v_usage.official_limit_neurons - v_usage.safety_margin_neurons
        - v_effective_used - v_usage.reserved_neurons)
    end,
    'analytics_synced_at', v_usage.analytics_synced_at,
    'analytics_status', case
      when v_usage.analytics_synced_at is null then 'pending'
      when v_usage.analytics_synced_at < now() - interval '30 minutes' then 'stale'
      else v_usage.analytics_status
    end,
    'analytics_stale', (v_usage.analytics_synced_at is null or v_usage.analytics_synced_at < now() - interval '30 minutes'),
    'resets_at', ((v_day + 1)::timestamp at time zone 'utc')
  );
end;
$$;

revoke all on function public.armex_reserve_cloudflare_ai_neurons(text,text,text,integer) from public, anon, authenticated;
revoke all on function public.armex_settle_cloudflare_ai_neurons(uuid,integer,text) from public, anon, authenticated;
revoke all on function public.armex_set_cloudflare_ai_analytics_usage(date,bigint,bigint,bigint,bigint,timestamptz) from public, anon, authenticated;
revoke all on function public.armex_get_cloudflare_ai_quota() from public, anon, authenticated;
grant execute on function public.armex_reserve_cloudflare_ai_neurons(text,text,text,integer) to service_role;
grant execute on function public.armex_settle_cloudflare_ai_neurons(uuid,integer,text) to service_role;
grant execute on function public.armex_set_cloudflare_ai_analytics_usage(date,bigint,bigint,bigint,bigint,timestamptz) to service_role;
grant execute on function public.armex_get_cloudflare_ai_quota() to service_role;
