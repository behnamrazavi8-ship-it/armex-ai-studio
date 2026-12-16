-- Run the Cloudflare Workers AI account-wide analytics sync every 15 minutes.
-- Before applying this migration, store the same random secret in Supabase Vault:
--   name = cloudflare_usage_sync_secret
-- The Edge Function secret CLOUDFLARE_USAGE_SYNC_SECRET must have the same value.
do $$
declare
  v_secret text;
begin
  if to_regclass('cron.job') is null or to_regclass('vault.decrypted_secrets') is null
     or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise notice 'Cloudflare AI analytics cron not scheduled: pg_cron, pg_net, or Vault is unavailable.';
    return;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'cloudflare_usage_sync_secret'
  limit 1;

  if v_secret is null or length(v_secret) < 32 then
    raise notice 'Cloudflare AI analytics cron not scheduled: add Vault secret cloudflare_usage_sync_secret (32+ chars), then rerun this migration.';
    return;
  end if;

  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'lokal-cloudflare-ai-usage-sync';

  perform cron.schedule(
    'lokal-cloudflare-ai-usage-sync',
    '*/15 * * * *',
    $job$
      select net.http_post(
        url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/cloudflare-ai-usage-sync',
        headers := jsonb_build_object(
          'content-type', 'application/json',
          'x-usage-sync-secret',
          (select decrypted_secret from vault.decrypted_secrets where name = 'cloudflare_usage_sync_secret' limit 1)
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 20000
      );
    $job$
  );
end;
$$;
