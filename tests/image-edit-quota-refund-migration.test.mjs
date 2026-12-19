import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("terminal image-edit failures refund reserved quota once without changing enqueue", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20261214010000_lokal_refund_failed_image_edit_quota.sql", import.meta.url),
    "utf8",
  );

  assert.match(migration, /add column if not exists quota_refunded boolean not null default false/);
  assert.doesNotMatch(migration, /create or replace function public\.armex_enqueue_image_edit\(/);
  assert.match(migration, /if coalesce\(p_retryable,true\) and v_job\.attempt_count<v_job\.max_attempts then/);
  assert.match(migration, /status='queued'[\s\S]*?quota_refunded',false/);
  assert.match(migration, /worker_lease_exhausted/);
  assert.match(migration, /usage_date=\(v_job\.created_at at time zone 'UTC'\)::date/);
  assert.match(migration, /usage_date=\(v_failed\.created_at at time zone 'UTC'\)::date/);
  assert.match(migration, /quota_refunded=false/);
  assert.match(migration, /input_storage_paths/);
});
