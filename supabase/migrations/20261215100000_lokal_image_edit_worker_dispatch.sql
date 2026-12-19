-- Dispatch queued LOKAL AI image edits to a dedicated FLUX.2 Klein worker.
-- The worker secret is generated once, stored encrypted in Vault, and only its
-- SHA-256 digest is readable by the service-role worker.

create table if not exists public.armex_image_edit_worker_auth (
  secret_hash text primary key,
  created_at timestamptz not null default now()
);
alter table public.armex_image_edit_worker_auth enable row level security;
revoke all on public.armex_image_edit_worker_auth from public, anon, authenticated;
grant select on public.armex_image_edit_worker_auth to service_role;

do $$
declare
  v_secret text;
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'lokal_image_edit_worker_secret'
  ) then
    v_secret := encode(gen_random_bytes(48), 'hex');
    insert into public.armex_image_edit_worker_auth(secret_hash)
      values (encode(digest(v_secret, 'sha256'), 'hex'));
    perform vault.create_secret(
      v_secret,
      'lokal_image_edit_worker_secret',
      'Private dispatch credential for the LOKAL AI image-edit worker'
    );
  end if;
end;
$$;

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
    url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/image-edit-worker',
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
revoke all on function public.armex_dispatch_image_edit_worker() from public, anon, authenticated;

drop trigger if exists armex_image_edit_dispatch_after_insert on public.armex_image_edit_jobs;
create trigger armex_image_edit_dispatch_after_insert
after insert on public.armex_image_edit_jobs
for each row when (new.status = 'queued')
execute function public.armex_dispatch_image_edit_worker();

do $$
begin
  if not exists (select 1 from cron.job where jobname = 'lokal-image-edit-worker-retry') then
    perform cron.schedule(
      'lokal-image-edit-worker-retry',
      '* * * * *',
      $command$
        select net.http_post(
          url := 'https://znendbwkmcldttugvwnr.supabase.co/functions/v1/image-edit-worker',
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
  end if;
end;
$$;
