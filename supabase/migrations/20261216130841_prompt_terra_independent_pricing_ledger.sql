create table if not exists public.prompt_terra_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id uuid not null,
  model text not null default 'gpt-6.1-terra',
  status text not null check (status in ('quoted','processing','succeeded','failed')),
  pricing_source text not null,
  input_rate_toman_per_million numeric(18,6) not null,
  output_rate_toman_per_million numeric(18,6) not null,
  markup_multiplier numeric(8,4) not null default 1.5,
  quote_max_toman numeric(18,4) not null,
  input_tokens bigint,
  output_tokens bigint,
  provider_cost_toman numeric(18,4),
  lokal_profit_toman numeric(18,4),
  customer_charge_toman numeric(18,4),
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_id),
  constraint prompt_terra_usage_positive_rates check (
    input_rate_toman_per_million >= 0 and output_rate_toman_per_million >= 0
    and markup_multiplier >= 1 and quote_max_toman >= 0
  ),
  constraint prompt_terra_usage_nonnegative_costs check (
    (provider_cost_toman is null or provider_cost_toman >= 0) and
    (lokal_profit_toman is null or lokal_profit_toman >= 0) and
    (customer_charge_toman is null or customer_charge_toman >= 0)
  )
);
create index if not exists prompt_terra_usage_user_created_idx
  on public.prompt_terra_usage (user_id, created_at desc);
alter table public.prompt_terra_usage enable row level security;
revoke all on table public.prompt_terra_usage from anon, authenticated;
grant all on table public.prompt_terra_usage to service_role;
