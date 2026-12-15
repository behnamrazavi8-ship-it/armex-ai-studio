-- Persist one output for each input image while keeping a single job/quota reservation.
alter table public.armex_image_edit_jobs
  add column if not exists output_storage_paths text[] not null default '{}';

create or replace function public.armex_complete_image_edit_job_multi(
  p_job_id uuid,
  p_worker_id uuid,
  p_output_storage_paths text[]
) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_count integer;
  v_user uuid;
  v_path text;
begin
  if p_output_storage_paths is null
     or cardinality(p_output_storage_paths) < 1
     or cardinality(p_output_storage_paths) > 3 then
    raise exception 'One to three output images are required' using errcode='22023';
  end if;

  select user_id into v_user from public.armex_image_edit_jobs where id=p_job_id;
  if v_user is null then raise exception 'Image edit job not found' using errcode='P0002'; end if;

  foreach v_path in array p_output_storage_paths loop
    if v_path is null or v_path not like v_user::text || '/edit/%' then
      raise exception 'Invalid output path' using errcode='22023';
    end if;
  end loop;

  update public.armex_image_edit_jobs
    set status='completed',
        output_storage_path=p_output_storage_paths[1],
        output_storage_paths=p_output_storage_paths,
        locked_by=null,lease_expires_at=null,error_code=null,
        completed_at=now(),updated_at=now()
    where id=p_job_id and status='processing'
      and locked_by=p_worker_id and lease_expires_at>now();
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$function$;

revoke all on function public.armex_complete_image_edit_job_multi(uuid,uuid,text[]) from public,anon,authenticated;
grant execute on function public.armex_complete_image_edit_job_multi(uuid,uuid,text[]) to service_role;
