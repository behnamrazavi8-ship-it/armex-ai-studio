-- Minimal disposable wallet schema for the toman-wallet migration integration test.
create table if not exists public.armex_wallets (
  user_id uuid primary key,
  balance bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.armex_credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  amount bigint not null,
  transaction_type text not null,
  idempotency_key text not null,
  description text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(user_id,idempotency_key)
);

create table if not exists public.profiles (
  id uuid primary key,
  credits integer not null default 20
);

create table if not exists public.armex_referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_user_id uuid not null,
  referred_user_id uuid not null unique,
  referral_code text not null,
  status text not null default 'pending',
  qualified_at timestamptz,
  rewarded_at timestamptz
);

create table if not exists public.armex_image_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id uuid not null,
  prompt text not null,
  model text not null,
  aspect_ratio text not null,
  resolution text not null default '1K',
  credits_charged bigint not null,
  status text not null default 'pending',
  error_code text,
  completed_at timestamptz,
  unique(user_id,request_id)
);

create table if not exists public.armex_image_jobs (
  job_id uuid primary key,
  user_id uuid not null,
  status text not null default 'queued',
  attempt_count integer not null default 0,
  max_attempts integer not null default 3,
  locked_by uuid,
  lease_expires_at timestamptz,
  available_at timestamptz not null default now(),
  last_error_code text,
  updated_at timestamptz not null default now()
);

insert into public.armex_wallets(user_id,balance) values
  ('11111111-1111-4111-8111-111111111111',300)
on conflict (user_id) do nothing;

insert into public.profiles(id,credits) values
  ('11111111-1111-4111-8111-111111111111',500)
on conflict (id) do nothing;

insert into public.armex_credit_transactions(user_id,amount,transaction_type,idempotency_key,description)
values
  ('11111111-1111-4111-8111-111111111111',500,'signup_bonus','signup_bonus:11111111-1111-4111-8111-111111111111','legacy signup gift'),
  ('11111111-1111-4111-8111-111111111111',-250,'usage','legacy-image-use','legacy image usage'),
  ('11111111-1111-4111-8111-111111111111',50,'refund','legacy-image-refund','legacy image refund')
on conflict (user_id,idempotency_key) do nothing;

insert into public.armex_image_generations(user_id,request_id,prompt,model,aspect_ratio,credits_charged,status)
values (
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'legacy image',
  '@cf/black-forest-labs/flux-1-schnell',
  '1:1',
  20,
  'completed'
)
on conflict (user_id,request_id) do nothing;
