-- Restore the fixed LOKAL platform margin for Zharf video to 10,000 toman.
-- Historical jobs retain their stored markup; only new jobs use this default.
alter table public.armex_zharf_video_jobs
  alter column markup_toman set default 10000;

comment on column public.armex_zharf_video_jobs.markup_toman is
  'Fixed LOKAL platform margin in toman, stored per job; new Zharf jobs default to 10000.';
