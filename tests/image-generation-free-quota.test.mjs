import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("new FLUX.1 Schnell jobs have zero wallet cost and retain legacy refund safety", async () => {
  const api = await read("../supabase/functions/armex-api/index.ts");
  const migration = await read("../supabase/migrations/20261217150000_lokal_free_image_generation_cloudflare_quota.sql");
  const worker = await read("../supabase/functions/image-generation-worker/index.ts");

  assert.match(api, /const IMAGE_CREDIT_COST = 0/);
  assert.match(api, /p_credits: IMAGE_CREDIT_COST/);
  assert.match(api, /credits_charged: 0/);
  assert.match(migration, /check \(credits_charged >= 0\)/);
  assert.match(migration, /if p_credits > 0 then/);
  assert.match(migration, /if v_job\.credits_charged > 0 then/);
  assert.match(migration, /if v_expired\.credits_charged > 0 then/);
  assert.match(worker, /armex_fail_image_job/);
  assert.match(worker, /p_retryable: retryable/);
});

test("FLUX prompt compilation and image inference reserve and settle shared Cloudflare Neurons", async () => {
  const api = await read("../supabase/functions/armex-api/index.ts");
  const quota = await read("../supabase/functions/armex-api/cloudflare-ai-quota.ts");
  const worker = await read("../supabase/functions/image-generation-worker/index.ts");

  const compiler = api.slice(api.indexOf("const generateImage ="), api.indexOf("const getImageJobStatus ="));
  assert.match(compiler, /@cf\/zai-org\/glm-4\.7-flash/);
  assert.ok(compiler.indexOf("existingImageJob") < compiler.indexOf("reserveCloudflareAi"));
  assert.match(compiler, /crypto\.randomUUID\(\)/);
  assert.match(compiler, /reserveCloudflareAi/);
  assert.match(compiler, /settleCloudflareAi/);
  assert.doesNotMatch(compiler, /OPENROUTER_URL|openRouterKey/);
  assert.match(worker, /reserveCloudflareAi/);
  assert.match(worker, /settleCloudflareAi/);
  assert.match(worker, /image_generation_flux_schnell/);
  assert.match(quota, /estimateFlux1SchnellNeurons/);
  assert.match(quota, /tiles \* 4\.8/);
  assert.match(quota, /Math\.max\(1, steps\) \* 9\.6/);
});

test("generation is dispatched to Supabase Edge Functions, not Weblines", async () => {
  const api = await read("../supabase/functions/armex-api/index.ts");
  const migration = await read("../supabase/migrations/20261217150000_lokal_free_image_generation_cloudflare_quota.sql");
  const worker = await read("../supabase/functions/image-generation-worker/index.ts");

  assert.match(api, /searchParams\.get\("action"\) === "image_generation_worker"/);
  assert.match(api, /functions\/v1\/image-generation-worker/);
  assert.match(migration, /lokal_image_generation_worker_secret/);
  assert.match(migration, /lokal-image-generation-worker-retry/);
  assert.match(migration, /armex_image_generation_dispatch_after_insert/);
  assert.doesNotMatch(worker, /weblines|lokal-ai-medium-worker/i);
});

test("daily quota status is visible and FLUX UI no longer advertises 5000 toman", async () => {
  const api = await read("../supabase/functions/armex-api/index.ts");
  const html = await read("../index.html");

  assert.match(api, /image_generation_quota/);
  assert.match(api, /armex_get_cloudflare_ai_quota/);
  assert.match(html, /سهمیه مشترک روزانه Cloudflare/);
  assert.match(html, /بدون کسر از کیف پول/);
  assert.doesNotMatch(html, /هزینه هر تصویر: ۵٬۰۰۰ تومان/);
  assert.doesNotMatch(html, /ساخت تصویر · ۵٬۰۰۰ تومان/);
});
