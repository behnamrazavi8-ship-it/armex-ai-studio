\set ON_ERROR_STOP on
begin;

do $$
declare
  v_user uuid := '10000000-0000-4000-8000-000000000001';
  v_conversation uuid := '20000000-0000-4000-8000-000000000002';
  v_message uuid := '30000000-0000-4000-8000-000000000003';
  v_attachment uuid := '40000000-0000-4000-8000-000000000004';
  v_job uuid := '50000000-0000-4000-8000-000000000005';
  v_worker uuid := '60000000-0000-4000-8000-000000000006';
  v_result text;
  v_attempts integer;
  v_status text;
begin
  insert into auth.users(id) values (v_user);
  insert into public.armex_conversations(id,user_id) values (v_conversation,v_user);
  insert into public.armex_messages(id,conversation_id,user_id,role,content)
    values (v_message,v_conversation,v_user,'user','test video prompt');
  insert into public.armex_chat_attachments(
    id,user_id,conversation_id,status,mime_type,storage_path
  ) values (v_attachment,v_user,v_conversation,'ready','image/png','test/input.png');

  insert into public.armex_video_generations(
    id,user_id,request_id,conversation_id,user_message_id,input_attachment_id,
    input_storage_path,prompt,credits_reserved,status,locked_by
  ) values (
    v_job,v_user,'70000000-0000-4000-8000-000000000007',v_conversation,
    v_message,v_attachment,'test/input.png','test prompt',25,'processing',v_worker
  );

  v_result := public.armex_retry_video_download(v_job,v_worker,'temporary_dns_failure');
  if v_result <> 'retry_scheduled' then raise exception 'first retry result: %',v_result; end if;
  select output_download_attempts,status into v_attempts,v_status
    from public.armex_video_generations where id=v_job;
  if v_attempts <> 1 or v_status <> 'processing' then
    raise exception 'first retry state incorrect: attempts %, status %',v_attempts,v_status;
  end if;

  update public.armex_video_generations set locked_by=v_worker where id=v_job;
  v_result := public.armex_retry_video_download(v_job,v_worker,'temporary_http_503');
  if v_result <> 'retry_scheduled' then raise exception 'second retry result: %',v_result; end if;
  select output_download_attempts,status into v_attempts,v_status
    from public.armex_video_generations where id=v_job;
  if v_attempts <> 2 or v_status <> 'processing' then
    raise exception 'second retry state incorrect: attempts %, status %',v_attempts,v_status;
  end if;

  update public.armex_video_generations set locked_by=v_worker where id=v_job;
  v_result := public.armex_retry_video_download(v_job,v_worker,'temporary_read_timeout');
  if v_result <> 'failed' then raise exception 'third retry result: %',v_result; end if;
  select output_download_attempts,status into v_attempts,v_status
    from public.armex_video_generations where id=v_job;
  if v_attempts <> 3 or v_status <> 'failed' then
    raise exception 'terminal retry state incorrect: attempts %, status %',v_attempts,v_status;
  end if;

  if (select count(*) from public.alpha_test_refunds
       where idempotency_key='alpha_video_refund:'||v_job::text
         and user_id=v_user and amount=25 and transaction_type='refund') <> 1 then
    raise exception 'expected exactly one idempotent refund';
  end if;

  v_result := public.armex_retry_video_download(v_job,v_worker,'late_retry');
  if v_result <> 'stale' then raise exception 'stale retry result: %',v_result; end if;

  begin
    update public.armex_video_generations set output_download_attempts=4 where id=v_job;
    raise exception 'attempt cap constraint did not reject 4';
  exception when check_violation then
    null;
  end;

  if has_function_privilege('anon',
      'public.armex_retry_video_download(uuid,uuid,text)','EXECUTE')
     or has_function_privilege('authenticated',
      'public.armex_retry_video_download(uuid,uuid,text)','EXECUTE')
     or not has_function_privilege('service_role',
      'public.armex_retry_video_download(uuid,uuid,text)','EXECUTE') then
    raise exception 'retry RPC execute grants are not service_role-only';
  end if;

  if has_table_privilege('anon','public.armex_video_generations','SELECT')
     or has_table_privilege('authenticated','public.armex_video_generations','SELECT')
     or not has_table_privilege('service_role','public.armex_video_generations','SELECT') then
    raise exception 'video table grants are not service_role-only';
  end if;
end $$;

rollback;
