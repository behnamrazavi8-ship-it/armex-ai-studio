import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("Alpha reconciliation is exposed only as an authenticated GET action", async () => {
  const index = await read("supabase/functions/armex-api/index.ts");
  const adapter = await read("supabase/functions/armex-api/alpha-video-api.ts");
  assert.match(index, /request\\.method === "GET"[\\s\\S]*?alpha_video_reconcile/);
  assert.match(adapter, /action === "alpha_video_reconcile"/);
  assert.match(adapter, /lokal_payment_admin === true/);
  assert.match(adapter, /db\\.auth\\.admin\\.getUserById\\(userId\\)/);
  assert.match(adapter, /supabaseAdmin client created only after the caller JWT was verified/);
});

test("Alpha reconciliation reads the provider list with a server-side secret and bounded timeout", async () => {
  const adapter = await read("supabase/functions/armex-api/alpha-video-api.ts");
  const start = adapter.indexOf('if (action === "alpha_video_reconcile")');
  // Keep the read-only contract scoped to its own handler. The separate recovery
  // action intentionally performs a guarded update after a unique strong match.
  const end = adapter.indexOf('if (action === "alpha_video_recover")', start);
  assert.ok(start >= 0 && end > start);
  const handler = adapter.slice(start, end);
  assert.match(handler, /Deno\\.env\\.get\\("ALPHA_API_KEY"\\)/);
  assert.match(handler, /https:\\/\\/api\\.appalpha\\.ir\\/v1\\/generations/);
  assert.match(handler, /method: "GET"/);
  assert.match(handler, /Authorization: "Bearer " \\+ apiKey/);
  assert.match(handler, /setTimeout\\(\\(\\) => controller\\.abort\\(\\), 12000\\)/);
  assert.doesNotMatch(handler, /\\.rpc\\(|\\.insert\\(|\\.update\\(|\\.delete\\(|method: "POST"/);
});

test("Alpha reconciliation returns only sanitized Wan 2.2 metadata, never provider outputs or secrets", async () => {
  const adapter = await read("supabase/functions/armex-api/alpha-video-api.ts");
  assert.match(adapter, /model !== VIDEO_MODEL/);
  assert.match(adapter, /\\["processing", "ready", "failed"\\]/);
  assert.match(adapter, /cinematic_prompt/);
  assert.match(adapter, /read_only: true/);
  assert.match(adapter, /slice\\(0, 50\\)/);
  assert.match(adapter, /buildReadOnlyMatches\\(unknownJobs, generations\\)/);
  assert.match(adapter, /eq\\("status", "submission_unknown"\\)/);
  assert.match(adapter, /is\\("alpha_generation_id", null\\)/);
  assert.match(adapter, /Math\\.abs\\(candidate\\.delta\\) <= 480/);
  assert.match(adapter, /uniqueNearest && supported/);
  assert.match(adapter, /statusValue === "completed"/);
  assert.doesNotMatch(adapter, /output:\\s*row\\.output|api_key:\\s*apiKey|signed_url/i);
});
