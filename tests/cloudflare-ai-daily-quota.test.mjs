import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Cloudflare quota migration uses UTC account-wide atomic reservations and service-role-only RPCs", async () => {
  const migration = await read("../supabase/migrations/20261216150000_lokal_cloudflare_ai_daily_quota.sql");
  assert.match(migration, /usage_date date primary key/);
  assert.match(migration, /safety_margin_neurons integer not null default 500/);
  assert.match(migration, /now\(\) at time zone 'utc'/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /greatest\(v_usage\.analytics_neurons, v_usage\.locally_accounted_neurons\)/);
  assert.match(migration, /daily_neuron_quota_exceeded/);
  assert.match(migration, /full conservative reservation/);
  assert.match(migration, /revoke all on function public\.armex_reserve_cloudflare_ai_neurons[\s\S]*from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.armex_reserve_cloudflare_ai_neurons[\s\S]*to service_role/);
});

test("Cloudflare analytics sync reads the complete account-wide UTC day", async () => {
  const sync = await read("../supabase/functions/cloudflare-ai-usage-sync/index.ts");
  assert.match(sync, /api\.cloudflare\.com\/client\/v4\/graphql/);
  assert.match(sync, /aiInferenceAdaptiveGroups/);
  assert.match(sync, /limit: 10000/);
  assert.match(sync, /datetime_geq: \$start/);
  assert.match(sync, /datetime_lt: \$end/);
  assert.match(sync, /armex_set_cloudflare_ai_analytics_usage/);
  assert.match(sync, /CLOUDFLARE_ANALYTICS_API_TOKEN/);
  assert.match(sync, /CLOUDFLARE_USAGE_SYNC_SECRET/);
});

test("all confirmed active Workers AI routes use the central quota ledger", async () => {
  const imageApi = await read("../supabase/functions/armex-api/image-edit-api.ts");
  const imageWorker = await read("../supabase/functions/image-edit-worker/index.ts");
  const promptWorkshop = await read("../supabase/functions/prompt-understanding-glm/index.ts");
  const api = await read("../supabase/functions/armex-api/index.ts");

  assert.match(imageApi, /reserveCloudflareAi/);
  assert.match(imageApi, /settleCloudflareAi/);
  assert.match(imageWorker, /reserveCloudflareAi/);
  assert.match(imageWorker, /settleCloudflareAi/);
  assert.match(promptWorkshop, /productionQuotaCall\(request, "reserve"/);
  assert.match(promptWorkshop, /productionQuotaCall\(request, "settle"/);
  assert.match(api, /body\.action === "cloudflare_ai_quota"/);
  assert.match(api, /CLOUDFLARE_QUOTA_INTERNAL_SECRET/);
});
