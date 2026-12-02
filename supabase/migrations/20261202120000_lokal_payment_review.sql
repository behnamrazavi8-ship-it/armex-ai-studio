-- Payment intake and review foundation for LOKAL AI.
-- Draft only: do not apply to production until reviewed and tested in an isolated project.

alter table public.armex_payment_orders
  add column if not exists payment_method text,
  add column if not exists asset text,
  add column if not exists network text,
  add column if not exists receipt_path text,
  add column if not exists submitted_txid text,
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_at timestamptz,
  add column if not exists rejection_reason text;

alter table public.armex_payment_orders
  add constraint armex_payment_orders_method_check
  check (payment_method is null or payment_method in ('bank_transfer', 'crypto'));

alter table public.armex_payment_orders
  add constraint armex_payment_orders_crypto_asset_check
  check (asset is null or asset in ('BNB', 'USDT'));

alter table public.armex_payment_orders
  add constraint armex_payment_orders_crypto_network_check
  check (network is null or network = 'BEP20');

-- Extend the existing provider lifecycle without removing its legacy states.
alter table public.armex_payment_orders
  drop constraint if exists armex_payment_orders_status_check;
alter table public.armex_payment_orders
  add constraint armex_payment_orders_status_check
  check (status in ('pending', 'paid', 'failed', 'cancelled', 'refunded', 'approved', 'rejected'));

create unique index if not exists armex_payment_orders_txid_unique
  on public.armex_payment_orders (lower(submitted_txid))
  where submitted_txid is not null and length(trim(submitted_txid)) > 0;

create index if not exists armex_payment_orders_user_created_idx
  on public.armex_payment_orders (user_id, created_at desc);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-receipts',
  'payment-receipts',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users upload own payment receipts" on storage.objects;
create policy "Users upload own payment receipts"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'payment-receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Users read own payment receipts" on storage.objects;
create policy "Users read own payment receipts"
on storage.objects for select to authenticated
using (
  bucket_id = 'payment-receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create or replace function public.armex_review_payment_order(
  p_order_id uuid,
  p_decision text,
  p_admin_user_id uuid,
  p_rejection_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_order public.armex_payment_orders%rowtype;
  v_granted boolean;
begin
  if p_order_id is null or p_admin_user_id is null
     or p_decision not in ('approve', 'reject') then
    raise exception 'Invalid payment review parameters';
  end if;

  select * into v_order
  from public.armex_payment_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Payment order not found';
  end if;

  if v_order.status <> 'pending' then
    raise exception 'Payment order is not pending';
  end if;

  if p_decision = 'approve' then
    if v_order.payment_method = 'bank_transfer'
       and nullif(v_order.receipt_path, '') is null then
      raise exception 'Bank receipt is required';
    end if;
    if v_order.payment_method = 'crypto'
       and nullif(v_order.submitted_txid, '') is null then
      raise exception 'Crypto transaction ID is required';
    end if;

    update public.armex_payment_orders
      set status = 'approved',
          reviewed_by = p_admin_user_id,
          reviewed_at = now(),
          rejection_reason = null,
          updated_at = now()
      where id = p_order_id;

    select public.armex_grant_credits(
      v_order.user_id,
      v_order.credits,
      'payment',
      'payment-order:' || v_order.id::text,
      'Wallet top-up approved',
      jsonb_build_object(
        'payment_order_id', v_order.id,
        'payment_method', v_order.payment_method,
        'asset', v_order.asset,
        'network', v_order.network,
        'provider_reference', v_order.provider_reference,
        'submitted_txid', v_order.submitted_txid
      )
    ) into v_granted;

    if not coalesce(v_granted, false) then
      raise exception 'Credit grant was already recorded; review rolled back';
    end if;
    return true;
  end if;

  update public.armex_payment_orders
    set status = 'rejected',
        reviewed_by = p_admin_user_id,
        reviewed_at = now(),
        rejection_reason = left(coalesce(p_rejection_reason, 'Rejected by administrator'), 500),
        updated_at = now()
    where id = p_order_id;

  return true;
end;
$function$;

revoke all on function public.armex_review_payment_order(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.armex_review_payment_order(uuid, text, uuid, text) to service_role;
