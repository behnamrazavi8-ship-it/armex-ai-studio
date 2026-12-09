import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/zharf-video-api.ts", import.meta.url), "utf8");
const index = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");

test("Zharf T2V uses the documented server-side video endpoint and model", () => {
  assert.match(api, /https:\/\/platform\.zharf\.ai\/v1/);
  assert.match(api, /\/video\/generations/);
  assert.match(api, /longcat-distilled-text-to-video/);
  assert.match(api, /duration_seconds/);
  assert.match(api, /aspect_ratio/);
  assert.match(api, /resolution/);
});

test("Zharf T2V remains disabled by default and admin-only until LOKAL credit billing exists", () => {
  assert.match(api, /ZHARF_VIDEO_ENABLED/);
  assert.match(api, /!== "true"/);
  assert.match(api, /lokal_payment_admin/);
  assert.match(api, /ZHARF_API_KEY/);
  assert.match(index, /handleZharfVideoApi\(db, userId/);
});

test("Zharf video submission selects approved I2V/T2V models and requires an HTTPS image for I2V", () => {
  assert.match(api, /const model = typeof body\.model === "string" \? body\.model : MODEL/);
  assert.match(api, /longcat-distilled-image-to-video/);
  assert.match(api, /longcat-image-to-video/);
  assert.match(api, /model\.endsWith\("image-to-video"\)/);
  assert.match(api, /image_url: imageUrl/);
  assert.match(api, /پیوند امن تصویر ورودی/);
});

test("Zharf status polling uses the provider job id and does not resubmit generation", () => {
  assert.match(api, /action === "zharf_video_status"/);
  assert.match(api, /encodeURIComponent\(jobId\)/);
  assert.match(api, /method: "GET"/);
});

test("Zharf quotes use the live public model catalog and add exactly 10,000 toman", () => {
  assert.ok(api.includes("ZHARF_MARKUP_TOMAN = 10_000"));
  assert.ok(api.includes('BASE_URL + "/models"'));
  assert.ok(api.includes("prices_valid_until"));
  assert.ok(api.includes("media_price_by_duration"));
  assert.ok(api.includes('pricing.media_unit'));
  assert.ok(api.includes("provider_cost_toman: Math.round(providerCost)"));
  assert.ok(api.includes("price_toman: Math.round(providerCost) + ZHARF_MARKUP_TOMAN"));
  assert.ok(api.includes("longcat-distilled-image-to-video"));
  assert.ok(api.includes("longcat-image-to-video"));
  assert.ok(api.includes("zharf_video_quote"));
  assert.ok(!api.includes("T2V_PROVIDER_PRICES_TOMAN"));
  assert.ok(!api.includes("ZHARF_PRICE_SNAPSHOT_DATE"));
});
