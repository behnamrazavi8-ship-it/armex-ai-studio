-- Route image-edit dispatch through armex-api so the model token stays
-- inside the existing API function's secret environment.

create or replace function public.armex_dispatch_image_edit_worker()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, vault, net, pg_temp
as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'lokal_image_edit_worker_secret'
  order by created_at desc
  limit 1;

  if v_secret is null then
    raise warning 'LOKAL image edit worker dispatch secret is unavailable';
    return new;
  end if;

  perform net.http_post(
    url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/armex-api?action=image_edit_worker',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-worker-secret', v_secret
    ),
    body := jsonb_build_object('source', 'queue_insert'),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'lokal-image-edit-worker-retry'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'lokal-image-edit-worker-retry',
    '* * * * *',
    $command$
      select net.http_post(
        url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/armex-api?action=image_edit_worker',
        headers := jsonb_build_object(
          'content-type', 'application/json',
          'x-worker-secret', (
            select decrypted_secret from vault.decrypted_secrets
            where name = 'lokal_image_edit_worker_secret'
            order by created_at desc limit 1
          )
        ),
        body := '{"source":"retry_sweep"}'::jsonb,
        timeout_milliseconds := 5000
      );
    $command$
  );
end;
$$;
