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

test("Zharf status polling uses the provider job id and does not resubmit generation", () => {
  assert.match(api, /action === "zharf_video_status"/);
  assert.match(api, /encodeURIComponent\(jobId\)/);
  assert.match(api, /method: "GET"/);
});

test("Zharf quotes add exactly 10,000 toman to the approved provider price snapshot", () => {
  assert.match(api, /ZHARF_MARKUP_TOMAN = 10_000/);
  assert.match(api, /T2V_PROVIDER_PRICES_TOMAN/);
  assert.match(api, /provider_cost_toman: providerCost/);
  assert.match(api, /price_toman: providerCost \+ ZHARF_MARKUP_TOMAN/);
  assert.match(api, /longcat-distilled-image-to-video/);
  assert.match(api, /longcat-image-to-video/);
  assert.match(api, /zharf_video_quote/);
});
