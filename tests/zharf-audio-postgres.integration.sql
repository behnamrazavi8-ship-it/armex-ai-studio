\set ON_ERROR_STOP on
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.armex_wallets(user_id,balance) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',50000);
do $audio_test$
declare
 v_user constant uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 v_req constant uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 v_job uuid; v_result jsonb; v_balance bigint; v_ok boolean; v_count integer;
begin
 if not exists (
   select 1 from information_schema.columns
   where table_schema='public' and table_name='armex_zharf_audio_jobs' and column_name='error_detail'
 ) then raise exception 'audio provider error detail column missing'; end if;
 v_result:=public.armex_reserve_zharf_audio_job(v_user,v_req,'tts','kokoro-tts','hello','{"voice":"af_heart"}'::jsonb,18000);
 if v_result->>'success'<>'true' then raise exception 'audio reservation failed: %',v_result; end if;
 v_job:=(v_result->>'job_id')::uuid;
 select balance into v_balance from public.armex_wallets where user_id=v_user;
 if v_balance<>32000 then raise exception 'reservation debit mismatch: %',v_balance; end if;
 v_result:=public.armex_reserve_zharf_audio_job(v_user,v_req,'tts','kokoro-tts','hello','{"voice":"af_heart"}'::jsonb,18000);
 if v_result->>'duplicate'<>'true' then raise exception 'idempotent duplicate not returned: %',v_result; end if;
 select balance into v_balance from public.armex_wallets where user_id=v_user;
 if v_balance<>32000 then raise exception 'duplicate request double debited: %',v_balance; end if;
 update public.armex_zharf_audio_jobs set status='processing' where id=v_job;
 v_result:=public.armex_settle_zharf_audio_job(v_job,8.0,v_user::text||'/output/'||v_job::text||'.mp3','audio/mpeg',null);
 if v_result->>'success'<>'true' or (v_result->>'final_cost_toman')::bigint<>18000 then raise exception 'audio settlement failed: %',v_result; end if;
 select balance into v_balance from public.armex_wallets where user_id=v_user;
 if v_balance<>32000 then raise exception 'settlement changed exact quoted amount: %',v_balance; end if;
 v_result:=public.armex_reserve_zharf_audio_job(v_user,'cccccccc-cccc-4ccc-8ccc-cccccccccccc','music','ace-step-15','prompt','{"duration_seconds":60}'::jsonb,20000);
 v_job:=(v_result->>'job_id')::uuid;
 v_ok:=public.armex_fail_zharf_audio_job(v_job,'failed','test_provider_failure');
 if not v_ok then raise exception 'failed audio job did not refund'; end if;
 select balance into v_balance from public.armex_wallets where user_id=v_user;
 if v_balance<>32000 then raise exception 'failed audio refund mismatch: %',v_balance; end if;
 v_result:=public.armex_reserve_zharf_audio_job(v_user,'dddddddd-dddd-4ddd-8ddd-dddddddddddd','tts','kokoro-tts','hello','{}'::jsonb,999999);
 if v_result->>'code'<>'insufficient_credits' then raise exception 'insufficient wallet was not rejected: %',v_result; end if;
 select count(*) into v_count from public.armex_zharf_audio_jobs where user_id=v_user and status='completed';
 if v_count<>1 then raise exception 'completed audio history missing'; end if;
 if not (select relrowsecurity from pg_class where oid='public.armex_zharf_audio_jobs'::regclass) then raise exception 'audio jobs RLS is disabled'; end if;
 if (select "public" from storage.buckets where id='lokal-zharf-audio') is distinct from false then raise exception 'audio bucket is not private'; end if;
 if has_function_privilege('anon','public.armex_reserve_zharf_audio_job(uuid,uuid,text,text,text,jsonb,bigint)','EXECUTE') then raise exception 'anon has audio billing RPC access'; end if;
 if not has_function_privilege('service_role','public.armex_reserve_zharf_audio_job(uuid,uuid,text,text,text,jsonb,bigint)','EXECUTE') then raise exception 'service_role missing audio billing RPC access'; end if;
end $audio_test$;
