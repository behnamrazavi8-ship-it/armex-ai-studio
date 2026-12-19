-- Preserve sanitized provider failure diagnostics without changing billing behavior.
alter table public.armex_zharf_audio_jobs
  add column if not exists error_detail text;
