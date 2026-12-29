create table if not exists public.lokal_business_tariff_requests (
  id uuid primary key default gen_random_uuid(),
  model_key text not null check (char_length(model_key) between 1 and 160),
  proposed_price_toman bigint not null check (proposed_price_toman > 0),
  reason text not null check (char_length(reason) between 5 and 1200),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_by uuid not null references auth.users(id) on delete restrict,
  reviewed_by uuid references auth.users(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists lokal_business_tariff_requests_status_created_idx
  on public.lokal_business_tariff_requests (status, created_at desc);

create table if not exists public.lokal_business_admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_role text not null check (actor_role in ('owner','business_admin')),
  action text not null check (char_length(action) between 1 and 100),
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists lokal_business_admin_audit_created_idx
  on public.lokal_business_admin_audit (created_at desc);

alter table public.lokal_business_tariff_requests enable row level security;
alter table public.lokal_business_admin_audit enable row level security;

revoke all on table public.lokal_business_tariff_requests from anon, authenticated;
revoke all on table public.lokal_business_admin_audit from anon, authenticated;
grant select, insert, update on table public.lokal_business_tariff_requests to service_role;
grant select, insert on table public.lokal_business_admin_audit to service_role;
