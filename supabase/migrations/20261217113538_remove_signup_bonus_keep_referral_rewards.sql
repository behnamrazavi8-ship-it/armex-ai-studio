CREATE OR REPLACE FUNCTION public.armex_activate_user(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record;
BEGIN
  -- New accounts no longer receive an automatic signup gift.
  -- Keep the inviter reward for each qualified referral.
  FOR r IN
    SELECT id, referrer_user_id
    FROM public.armex_referrals
    WHERE referred_user_id = p_user_id
      AND status = 'pending'
    FOR UPDATE
  LOOP
    UPDATE public.armex_referrals
      SET status = 'qualified', qualified_at = now()
      WHERE id = r.id;

    IF public.armex_grant_credits(
      r.referrer_user_id,
      20000,
      'referral_bonus',
      'referral_bonus:' || r.id::text,
      'پاداش دعوت موفق برای تولید تصویر',
      jsonb_build_object('referral_id', r.id, 'eligible_for', 'image_generation', 'wallet_unit', 'toman')
    ) THEN
      UPDATE public.armex_referrals
        SET status = 'rewarded', rewarded_at = now()
        WHERE id = r.id;
    END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- Preserve the legacy profile row, but do not grant signup credits.
  INSERT INTO public.profiles (
    id,
    username,
    full_name,
    credits
  )
  VALUES (
    NEW.id,
    NULL,
    NULL,
    0
  );

  RETURN NEW;
END;
$function$;
