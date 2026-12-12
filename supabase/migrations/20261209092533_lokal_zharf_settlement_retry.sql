create or replace function public.armex_settle_zharf_video_job(
  p_job_id uuid,
  p_provider_cost_zharf numeric,
  p_storage_path text,
  p_mime_type text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.armex_zharf_video_jobs%rowtype;
  v_provider_cost bigint;
  v_final bigint;
  v_delta bigint;
  v_ok boolean;
begin
  if p_job_id is null or p_provider_cost_zharf is null or p_provider_cost_zharf < 0
     or nullif(btrim(p_storage_path),'') is null
     or p_mime_type not in ('video/mp4','video/webm') then
    raise exception 'Invalid Zharf settlement parameters' using errcode='22023';
  end if;
  select * into v_job from public.armex_zharf_video_jobs where id=p_job_id for update;
  if not found then return jsonb_build_object('success',false,'code','job_not_found'); end if;
  if v_job.status='completed' then
    return jsonb_build_object('success',true,'duplicate',true,'final_cost_toman',v_job.final_cost_toman);
  end if;
  if v_job.status not in ('processing','submission_unknown','billing_review') then
    return jsonb_build_object('success',false,'code','invalid_job_state');
  end if;
  v_provider_cost:=ceil(p_provider_cost_zharf*1000)::bigint;
  v_final:=v_provider_cost+v_job.markup_toman;
  v_delta:=v_final-v_job.reserved_toman;
  if v_delta>0 then
    v_ok:=public.armex_debit_credits(v_job.user_id,v_delta,'zharf_video_adjust:'||v_job.id::text,
      'تسویه اختلاف هزینه واقعی ویدئوی ژرف',
      jsonb_build_object('job_id',v_job.id,'provider','zharf','model',v_job.model));
    if not v_ok then
      update public.armex_zharf_video_jobs set status='billing_review',
        provider_cost_zharf=p_provider_cost_zharf,final_cost_toman=v_final,
        output_storage_path=p_storage_path,output_mime_type=p_mime_type,
        error_code='insufficient_balance_for_final_settlement',updated_at=now()
        where id=p_job_id;
      return jsonb_build_object('success',false,'code','billing_review','final_cost_toman',v_final);
    end if;
  elsif v_delta<0 then
    perform public.armex_grant_credits(v_job.user_id,abs(v_delta),'refund',
      'zharf_video_adjust_refund:'||v_job.id::text,'بازگشت مازاد رزرو ویدئوی ژرف',
      jsonb_build_object('job_id',v_job.id,'provider','zharf','model',v_job.model));
  end if;
  update public.armex_zharf_video_jobs set status='completed',
    provider_cost_zharf=p_provider_cost_zharf,final_cost_toman=v_final,
    output_storage_path=p_storage_path,output_mime_type=p_mime_type,error_code=null,
    completed_at=now(),updated_at=now() where id=p_job_id;
  return jsonb_build_object('success',true,'final_cost_toman',v_final);
end;
$$;