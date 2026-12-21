\set ON_ERROR_STOP on
insert into public.armex_zharf_video_jobs (id,user_id,status,provider_job_id,created_at) values
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','processing','provider-processing',now()-interval '4 minutes'),
 ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','submission_unknown','provider-unknown',now()-interval '3 minutes'),
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','submission_unknown',null,now()-interval '2 minutes'),
 ('00000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','submitting','provider-submitting',now()-interval '1 minute'),
 ('00000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','billing_review','provider-review',now()),
 ('00000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','submitting',null,now());

set role service_role;

do $worker_test$
declare
  v_job public.armex_zharf_video_jobs%rowtype;
  v_token uuid := '20000000-0000-4000-8000-000000000001';
  v_released boolean;
begin
  select * into v_job from public.armex_claim_zharf_video_job(v_token);
  if not found or v_job.id is distinct from '00000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'expected processing job to be claimed first';
  end if;
  if v_job.worker_lease_token <> v_token or v_job.worker_lease_until <= now() then
    raise exception 'processing job lease was not applied';
  end if;
  select public.armex_release_zharf_video_job(v_job.id,v_token,true,null) into v_released;
  if not v_released then raise exception 'processing job lease was not released'; end if;
  update public.armex_zharf_video_jobs set status='completed' where id=v_job.id;

  select * into v_job from public.armex_claim_zharf_video_job(v_token);
  if not found or v_job.id is distinct from '00000000-0000-4000-8000-000000000002'::uuid then
    raise exception 'known-provider submission_unknown job was not claimed';
  end if;
  select public.armex_release_zharf_video_job(v_job.id,v_token,true,'retry_test') into v_released;
  if not v_released then raise exception 'submission_unknown lease was not released'; end if;
  update public.armex_zharf_video_jobs set status='completed' where id=v_job.id;

  select * into v_job from public.armex_claim_zharf_video_job(v_token);
  if v_job.id is not null then
    raise exception 'worker claimed a submitting or provider-ID-less ambiguous job: %', v_job.id;
  end if;

  update public.armex_zharf_video_jobs
     set worker_lease_token=v_token, worker_lease_until=now()+interval '1 minute'
   where id='00000000-0000-4000-8000-000000000005';
  select public.armex_release_zharf_video_job('00000000-0000-4000-8000-000000000005',v_token,false,'billing_review') into v_released;
  if not v_released then raise exception 'billing_review lease was not released'; end if;
  if exists (select 1 from public.armex_zharf_video_jobs where id='00000000-0000-4000-8000-000000000005' and worker_lease_token is not null) then
    raise exception 'billing_review retained a stale worker lease';
  end if;


  -- The provider ID is attached before quote metadata arrives, then the
  -- same ID can be enriched idempotently once quote fields are validated.
  if not public.armex_attach_zharf_video_provider_id(
    '00000000-0000-4000-8000-000000000006'::uuid,'provider-accepted-early'
  ) then raise exception 'provider ID was not attached immediately'; end if;
  select * into v_job from public.armex_zharf_video_jobs
   where id='00000000-0000-4000-8000-000000000006';
  if v_job.provider_job_id <> 'provider-accepted-early' or v_job.status <> 'submission_unknown' then
    raise exception 'early provider ID persistence did not retain a recoverable state';
  end if;
  if not public.armex_set_zharf_video_provider_job(
    v_job.id,'provider-accepted-early',0.25,0.30
  ) then raise exception 'same provider ID quote enrichment failed'; end if;
  select * into v_job from public.armex_zharf_video_jobs where id=v_job.id;
  if v_job.status <> 'processing' or v_job.provider_estimated_cost_zharf <> 0.25
     or v_job.provider_max_cost_zharf <> 0.30 then
    raise exception 'provider quote enrichment did not complete the transition';
  end if;

  if has_function_privilege('anon','public.armex_claim_zharf_video_job(uuid)','EXECUTE') then
    raise exception 'anon unexpectedly has claim RPC access';
  end if;
  if not has_function_privilege('service_role','public.armex_claim_zharf_video_job(uuid)','EXECUTE') then
    raise exception 'service_role is missing claim RPC access';
  end if;
end;
$worker_test$;

reset role;
