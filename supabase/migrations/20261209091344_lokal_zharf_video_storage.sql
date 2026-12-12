-- Private storage for Zharf video outputs. All access is mediated by armex-api.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lokal-zharf-videos','lokal-zharf-videos',false,52428800,array['video/mp4','video/webm'])
on conflict (id) do update
set public=false, file_size_limit=52428800, allowed_mime_types=array['video/mp4','video/webm'];