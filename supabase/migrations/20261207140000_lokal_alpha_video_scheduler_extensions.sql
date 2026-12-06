-- Enable the supported Postgres scheduler and async HTTP client for the
-- production Alpha Video worker. No job is scheduled by this migration.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
