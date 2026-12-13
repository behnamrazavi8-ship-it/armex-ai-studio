import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("terminal image-edit failures refund their reserved daily quota once", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20261214010000_lokal_refund_failed_image_edit_quota.sql", import.meta.url),
    "utf8",
  );

  assert.match(migration, /quota_usage_date date/);
  assert.match(migration, /quota_refunded boolean not null default false/);
  assert.match(migration, /if coalesce\(p_retryable,true\) and v_job\.attempt_count<v_job\.max_attempts then/);
  assert.match(migration, /if not v_job\.quota_refunded then[\s\S]*?edits_used=greatest\(0,edits_used-1\)/);
  assert.match(migration, /quota_refunded=true/);
  assert.match(migration, /quota_refunded',not v_job\.quota_refunded/);
});
