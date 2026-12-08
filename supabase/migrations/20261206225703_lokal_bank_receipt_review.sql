-- Additive metadata for secure card-to-card receipt submission and review.
alter table public.armex_payment_orders
  add column if not exists request_id uuid,
  add column if not exists receipt_mime_type text,
  add column if not exists receipt_sha256 text,
  add column if not exists receipt_analysis jsonb,
  add column if not exists receipt_submitted_at timestamptz;

create unique index if not exists armex_payment_orders_user_request_id_unique
  on public.armex_payment_orders(user_id, request_id)
  where request_id is not null;

create unique index if not exists armex_payment_orders_receipt_sha256_unique
  on public.armex_payment_orders(receipt_sha256)
  where receipt_sha256 is not null;

alter table public.armex_payment_orders
  drop constraint if exists armex_payment_orders_receipt_mime_type_check;

alter table public.armex_payment_orders
  add constraint armex_payment_orders_receipt_mime_type_check
  check (receipt_mime_type is null or receipt_mime_type in ('image/jpeg','image/png','image/webp'));

comment on column public.armex_payment_orders.request_id is
  'Client-generated idempotency UUID for a card-to-card top-up request.';
comment on column public.armex_payment_orders.receipt_sha256 is
  'SHA-256 of the uploaded receipt bytes; unique across payment orders to reject exact duplicate receipts.';
comment on column public.armex_payment_orders.receipt_analysis is
  'Server-side AI OCR extraction and comparison hints; never an automatic payment approval.';
comment on column public.armex_payment_orders.receipt_submitted_at is
  'Timestamp when the uploaded receipt passed server-side file validation and entered manual review.';
