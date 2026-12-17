CREATE OR REPLACE FUNCTION public.armex_grant_credits(
  p_user_id uuid,
  p_amount bigint,
  p_type text,
  p_idempotency_key text,
  p_description text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_image_gift bigint := 0;
  v_paid bigint := 0;
  v_metadata jsonb := coalesce(p_metadata, '{}'::jsonb);
BEGIN
  IF p_user_id IS NULL OR p_amount IS NULL OR p_amount <= 0
     OR nullif(p_idempotency_key, '') IS NULL THEN
    RAISE EXCEPTION 'Invalid wallet grant parameters';
  END IF;

  -- Signup grants are disabled. Referral rewards remain available.
  IF p_type = 'signup_bonus' THEN
    RAISE EXCEPTION 'Signup bonus is disabled';
  END IF;

  INSERT INTO public.armex_wallets(user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  PERFORM 1 FROM public.armex_wallets WHERE user_id = p_user_id FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.armex_credit_transactions
    WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
  ) THEN
    RETURN false;
  END IF;

  IF p_type = 'referral_bonus' THEN
    v_image_gift := p_amount;
    v_metadata := v_metadata || jsonb_build_object('wallet_bucket', 'image_gift');
  ELSIF p_type = 'refund' AND v_metadata ? 'image_gift_debited' THEN
    v_image_gift := greatest(0, coalesce((v_metadata->>'image_gift_debited')::bigint, 0));
    v_paid := greatest(0, coalesce((v_metadata->>'paid_debited')::bigint, 0));
    IF v_image_gift + v_paid <> p_amount THEN
      RAISE EXCEPTION 'Image refund does not match original debit';
    END IF;
    v_metadata := v_metadata || jsonb_build_object('wallet_bucket', 'split_refund');
  ELSE
    v_paid := p_amount;
    v_metadata := v_metadata || jsonb_build_object('wallet_bucket', 'paid');
  END IF;

  UPDATE public.armex_wallets
  SET image_gift_balance_toman = image_gift_balance_toman + v_image_gift,
      balance = balance + v_paid,
      updated_at = now()
  WHERE user_id = p_user_id;

  INSERT INTO public.armex_credit_transactions(
    user_id, amount, transaction_type, idempotency_key, description, metadata
  ) VALUES (
    p_user_id, p_amount, p_type, p_idempotency_key, p_description,
    v_metadata || jsonb_build_object('wallet_unit', 'toman')
  );

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_credit_transaction(
  p_user_id uuid,
  p_amount integer,
  p_transaction_type text,
  p_reference_key text,
  p_description text DEFAULT NULL::text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_new_balance integer;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid user ID';
  END IF;

  IF p_amount IS NULL OR p_amount = 0 THEN
    RAISE EXCEPTION 'Invalid credit amount';
  END IF;

  IF p_reference_key IS NULL
     OR length(trim(p_reference_key)) = 0
     OR length(p_reference_key) > 200 THEN
    RAISE EXCEPTION 'Invalid reference key';
  END IF;

  IF p_transaction_type NOT IN (
    'referral_bonus',
    'ad_reward',
    'purchase',
    'usage',
    'refund',
    'admin_adjustment'
  ) THEN
    RAISE EXCEPTION 'Invalid transaction type';
  END IF;

  IF p_transaction_type = 'referral_bonus'
     AND p_amount <> 200 THEN
    RAISE EXCEPTION 'Referral bonus must be 200 credits';
  END IF;

  IF p_transaction_type IN (
    'referral_bonus',
    'ad_reward',
    'purchase',
    'refund'
  ) AND p_amount < 0 THEN
    RAISE EXCEPTION 'This transaction type must be positive';
  END IF;

  IF p_transaction_type = 'usage'
     AND p_amount > 0 THEN
    RAISE EXCEPTION 'Usage must be negative';
  END IF;

  UPDATE public.profiles
  SET credits = credits + p_amount
  WHERE id = p_user_id
    AND credits + p_amount >= 0
  RETURNING credits INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found or insufficient credits';
  END IF;

  INSERT INTO public.credit_transactions (
    user_id, amount, transaction_type, reference_key, description
  )
  VALUES (
    p_user_id, p_amount, p_transaction_type, trim(p_reference_key), p_description
  );

  RETURN v_new_balance;
END;
$function$;
