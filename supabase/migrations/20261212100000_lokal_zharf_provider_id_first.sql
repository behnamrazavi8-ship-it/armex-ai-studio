-- Persist the provider's accepted job ID before validating optional quote metadata.
-- This is additive and is intentionally applied only through the reviewed migration flow.
create or replace function public.armex_attach_zharf_video_provider_id(
  p_job_id uuid,
  p_provider_job_id text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_count integer;
begin
  if p_job_id is null or nullif(btrim(p_provider_job_id),'') is null
     or char_length(p_provider_job_id) > 160 then
    raise exception 'Invalid Zharf provider job ID' using errcode='22023';
  end if;
  update public.armex_zharf_video_jobs
     set provider_job_id=btrim(p_provider_job_id),
         status='submission_unknown',
         error_code='provider_cost_unverified',
         updated_at=now()
   where id=p_job_id
     and status in ('submitting','submission_unknown')
     and provider_job_id is null;
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

-- The second-stage quote update must accept the same already-persisted provider ID.
create or replace function public.armex_set_zharf_video_provider_job(
  p_job_id uuid,
  p_provider_job_id text,
  p_estimated_cost_zharf numeric,
  p_max_cost_zharf numeric
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_count integer;
begin
  if p_job_id is null or nullif(btrim(p_provider_job_id),'') is null
     or char_length(p_provider_job_id) > 160
     or p_estimated_cost_zharf is null or p_estimated_cost_zharf < 0
     or p_max_cost_zharf is null or p_max_cost_zharf < p_estimated_cost_zharf then
    raise exception 'Invalid Zharf provider job details' using errcode='22023';
  end if;
  update public.armex_zharf_video_jobs
     set provider_job_id=btrim(p_provider_job_id),
         provider_estimated_cost_zharf=p_estimated_cost_zharf,
         provider_max_cost_zharf=p_max_cost_zharf,
         status='processing',
         error_code=null,
         updated_at=now()
   where id=p_job_id
     and status in ('submitting','submission_unknown','processing')
     and (provider_job_id is null or provider_job_id=btrim(p_provider_job_id));
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

revoke all on function public.armex_attach_zharf_video_provider_id(uuid,text) from public, anon, authenticated;
grant execute on function public.armex_attach_zharf_video_provider_id(uuid,text) to service_role;
