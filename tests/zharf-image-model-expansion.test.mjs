import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const imageApi = await readFile(new URL("../supabase/functions/armex-api/zharf-image-api.ts", import.meta.url), "utf8");
const editApi = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");
const legacyEditApi = await readFile(new URL("../supabase/functions/armex-api/image-edit-api.ts", import.meta.url), "utf8");
const editor = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");
const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const index = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261217110000_lokal_zharf_image_edit_models.sql", import.meta.url), "utf8");

test("GPT Image 2 and FLUX 3 Klein use current live catalog prices", () => {
  assert.match(imageApi, /"1K": \{ low: 5\.1056, medium: 17\.8696, high: 66\.3726 \}/);
  assert.match(imageApi, /"2K": \{ low: 7\.6584, medium: 33\.1863, high: 127\.6396 \}/);
  assert.match(imageApi, /"4K": \{ low: 12\.764, medium: 53\.6087, high: 211\.8818 \}/);
  assert.match(imageApi, /"768": 2\.0423, "1K": 2\.2976, "1\.5K": 2\.8081, "2K": 3\.574, "4K": 9\.1901/);
  assert.match(html, /"gpt-image-2":\{"1K":\{low:5106,medium:17870,high:66373\}/);
  assert.match(html, /"flux-3-klein":\{"768":2043,"1K":2298,"1\.5K":2809,"2K":3574,"4K":9191\}/);
  for (const price of ["۱۰٬۱۰۶", "۲۲٬۸۷۰", "۷۱٬۳۷۳", "۱۲٬۶۵۹", "۳۸٬۱۸۷", "۱۳۲٬۶۴۰", "۱۷٬۷۶۴", "۵۸٬۶۰۹", "۲۱۶٬۸۸۲", "۷٬۰۴۳", "۷٬۲۹۸", "۷٬۸۰۹", "۸٬۵۷۴", "۱۴٬۱۹۱"]) {
    assert.ok(html.includes(price), "missing live image tariff " + price);
  }
});

test("five additional generation models have fixed 5,000 toman margin and live provider validation", () => {
  const expected = [
    ["recraft-v4-1-flash", "Recraft V4.1 Flash", 1.787, 6787],
    ["seedream-5-0-flash", "Seedream 5.0 Flash", 4.5951, 9596],
    ["qwen-image-2-1-turbo", "Qwen Image 2.1 Turbo", 5.1056, 10106],
    ["gpt-image-2-5-sunburst", "GPT Image 2.5 Sunburst", 7.6584, 12659],
    ["grok-imagine-image-2-0", "Grok Imagine Image 2.0", 10.2112, 15212],
  ];
  for (const [id, name, provider, finalPrice] of expected) {
    assert.ok(imageApi.includes(JSON.stringify(id)));
    assert.ok(imageApi.includes(JSON.stringify(name)));
    assert.ok(imageApi.includes("providerZharf: " + provider));
    assert.ok(html.includes('value="' + id + '"'));
    assert.ok(html.includes(finalPrice.toLocaleString("fa-IR")));
  }
  assert.match(imageApi, /const MARKUP_TOMAN = 5_000/);
  assert.match(imageApi, /pricing\.media_unit.*image/);
  assert.match(imageApi, /IMAGE_MODEL_NOT_AVAILABLE_OR_TARIFF_CHANGED/);
  assert.match(imageApi, /selectedTier/);
  assert.match(imageApi, /payload\.quality = EXTRA_GENERATION_MODELS\[model\]\.quality/);
  assert.match(index, /"zharf_image_quote", "create_zharf_image"/);
  assert.match(imageApi, /resolveLegacyGenerationModel\(apiKey, model, resolution, quality\)/);
  assert.match(imageApi, /IMAGE_MODEL_NOT_AVAILABLE_OR_TARIFF_CHANGED/);
  assert.match(imageApi, /String\(item\.id \|\| ""\) === expectedId/);
});

test("five paid edit models remain available and free FLUX editing is retired", () => {
  const expected = [
    ["muse-image-edit", "Muse Image (image-to-image)", 5.0424, 10043],
    ["seedream-v5-5-edit", "Seedream V5.5 (image-to-image)", 7.5636, 15830],
    ["grok-imagine-edit", "Grok Imagine — Edit", 7.5636, 12566],
    ["gpt-image-2-5-sunburst-edit", "GPT Image 2.5 Sunburst (image-to-image)", 10.0848, 15085],
    ["minimax-h3-image-edit", "MiniMax H3 Image (image-to-image)", 15.1272, 20128],
  ];
  for (const [id, name] of expected) {
    assert.ok(editApi.includes(JSON.stringify(id)));
    assert.ok(editApi.includes(JSON.stringify(name)));
    assert.ok(editor.includes('value="' + id + '"'));
  }
  assert.match(editApi, /const MODELS: Record<string, \{ name: string; quality\?: string \}>/);
  assert.match(editApi, /BASE \+ "\/models"/);
  assert.match(editApi, /const providerZharf = config\.quality \? Number\(selectedTier\?\.zharf\) : Number\(pricing\.per_unit\)/);
  assert.match(editApi, /const inputImageZharf = Number\(pricing\.input_image \?\? 0\)/);
  assert.match(editApi, /const inputImagesIncluded = Number\(pricing\.input_images_included \?\? 0\)/);
  assert.match(editor, /action: "zharf_image_edit_quote"/);
  assert.doesNotMatch(editor, /۱۰٬۰۴۳ تومان|۱۵٬۸۳۰ تومان|۱۲٬۵۶۶ تومان|۱۵٬۰۸۵ تومان|۲۰٬۱۲۸ تومان/);
  assert.match(editApi, /BASE \+ "\/images\/edits"/);
  assert.match(editApi, /armex_enqueue_zharf_image_edit/);
  assert.match(editApi, /armex_complete_zharf_image_edit/);
  assert.match(editApi, /armex_fail_zharf_image_edit/);
  assert.match(editApi, /const finalToman = ceilToman\(providerCostZharf\) \+ 5000/);
  assert.match(editApi, /resolved\.providerZharf/);
  assert.match(editApi, /resolved\.inputImagesIncluded/);
  assert.match(editApi, /resolved\.inputImageZharf/);
  assert.match(editApi, /catalogInputImage|inputImageZharf/);
  assert.match(editApi, /selectedTier/);
  assert.match(editApi, /form\.set\("quality", config\.quality\)/);
  assert.match(editApi, /form\.set\("response_format", "b64_json"\)/);
  assert.match(editApi, /AbortSignal\.timeout\(130000\)/);
  assert.match(editApi, /UNTRUSTED_IMAGE_EDIT_ARTIFACT_URL/);
  assert.match(editApi, /UNTRUSTED_IMAGE_EDIT_ARTIFACT_REDIRECT/);
  assert.match(editApi, /IMAGE_EDIT_ARTIFACT_MIME_INVALID/);
  assert.match(editor, /liveEditQuote = Number\(quote\.price_toman\)/);
  assert.match(editor, /input_count: inputCount/);
  assert.match(editor, /expected_price_toman: liveEditQuote/);
  assert.match(editor, /action: "zharf_image_edit"/);
  assert.match(editor, /const paid = true/);
  assert.doesNotMatch(editor, /value="flux-free"/);
  assert.match(legacyEditApi, /مدل رایگان Cloudflare برای ویرایش تصویر غیرفعال شده است/);
  assert.match(index, /handleZharfImageEditApi/);
  assert.match(index, /if \(body\.action === "zharf_image_edit" \|\| body\.action === "zharf_image_edit_quote"\)\s*\{\s*return await handleZharfImageEditApi\(db, userId, body, cors\);/);
  assert.match(migration, /p_reserved_toman/);
});

test("existing image editor and generation pages are extended in place without new routes", () => {
  assert.match(html, /id="imageModel"/);
  assert.match(html, /value="recraft-v4-1-flash"/);
  assert.match(editor, /id="ie-model"/);
  assert.doesNotMatch(editor, /value="flux-free"/);
  assert.match(editor, /value="muse-image-edit"/);
  assert.match(imageApi, /const GPT_ASPECTS = new Set\(\["1:1","3:2","16:9","21:9","9:16","2:3","3:4","4:5"\]\)/);
  assert.match(html, /const gptRatios=\["1:1","3:2","16:9","21:9","9:16","2:3","3:4","4:5"\]/);
  assert.doesNotMatch(html, /<option>1:9<\/option>/);
  assert.doesNotMatch(editor, /page-image-editor-premium/);
});


test("homepage has one unified image tariff summary and studios contain no duplicate tariff catalog", () => {
  const pricingStart = html.indexOf('id="image-pricing"');
  const pricingEnd = html.indexOf("</section>", pricingStart);
  const pricing = html.slice(pricingStart, pricingEnd);
  assert.match(pricing, /class="pricing-card pricing-featured image-pricing-summary"/);
  assert.match(pricing, /تعرفهٔ تولید و ویرایش تصویر/);
  assert.equal((pricing.match(/class="image-tariff-item"/g) || []).length, 12);
  assert.match(pricing, /image-tariff-options/);
  assert.match(html, /با یک بار شارژ حساب به همه مدل ها دسترسی داشته باش💫/);
  assert.match(html, /lokal-topup-message/);
  for (const price of ["۶٬۷۸۷", "۹٬۵۹۶", "۱۰٬۱۰۶", "۱۲٬۶۵۹", "۱۵٬۲۱۲"]) {
    assert.ok(pricing.includes(price), "missing static image-generation tariff " + price);
  }
  for (const model of ["muse-image-edit", "seedream-v5-5-edit", "grok-imagine-edit", "gpt-image-2-5-sunburst-edit", "minimax-h3-image-edit"]) {
    assert.ok(pricing.includes('data-image-edit-price="' + model + '"'), "missing live image-edit tariff " + model);
  }
  const imagePageStart = html.indexOf('id="page-image"');
  const imagePageEnd = html.indexOf('id="page-video"', imagePageStart);
  assert.doesNotMatch(html.slice(imagePageStart, imagePageEnd), /image-model-catalog/);
  assert.doesNotMatch(editor, /image-model-catalog/);
});

test("mobile chat keeps the model selector compact and all composer actions visible in one row", () => {
  assert.match(chat, /flex-flow:row nowrap/);
  assert.match(chat, /chat-model-picker select\{flex:0 1 auto;width:clamp\(88px,29vw,128px\)/);
  assert.match(chat, /#chat-history-toggle,#chat-attach,#chat-send\{display:inline-flex!important;flex:0 0 auto;width:auto!important/);
  assert.match(chat, /#chat-send\{visibility:visible!important\}/);
  assert.doesNotMatch(chat, /grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\) auto/);
});


test("the generic FLUX.2 edit worker cannot claim or process paid Zharf edit jobs", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20261218130000_lokal_image_edit_worker_model_isolation.sql", import.meta.url), "utf8");
  const worker = await readFile(new URL("../supabase/functions/image-edit-worker/index.ts", import.meta.url), "utf8");
  const claim = migration.slice(migration.indexOf("create or replace function public.armex_claim_image_edit_job"), migration.indexOf("create or replace function public.armex_heartbeat_image_edit_job"));
  assert.match(claim, /model='@cf\/black-forest-labs\/flux-2-klein-4b'/);
  assert.equal((claim.match(/model='@cf\/black-forest-labs\/flux-2-klein-4b'/g) || []).length, 2);
  assert.match(worker, /String\(job\.model \|\| ""\) !== MODEL/);
  assert.match(worker, /unsupported_model_skipped/);
  assert.match(worker, /locked_by: String\(job\.request_id \|\| ""\)/);
});


test("Zharf image generation and paid editing return immediately and retain recoverable job state", async () => {
  const imageApi = await readFile(new URL("../supabase/functions/armex-api/zharf-image-api.ts", import.meta.url), "utf8");
  const editApi = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");
  const editor = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");
  const editStatusApi = await readFile(new URL("../supabase/functions/armex-api/image-edit-api.ts", import.meta.url), "utf8");
  assert.match(imageApi, /runtime\.waitUntil\(task\)/);
  assert.match(imageApi, /stale_submission_no_provider_job_id/);
  assert.match(editStatusApi, /stale_submission_no_provider_job_id/);
  assert.match(editor, /stale_submission_no_provider_job_id/);
  assert.match(imageApi, /status:"submitting"/);
  assert.match(html, /const maxAttempts=120/);
  assert.match(editApi, /runtime\.waitUntil\(task\)/);
  assert.match(editApi, /markEditUnknown\(db, jobId, requestId, "submission_transport_unknown"\)/);
  assert.match(editApi, /markEditUnknown\(db, jobId, requestId, "provider_submission_unknown"\)/);
  assert.match(editor, /lokal_image_edit_pending_v1:/);
  assert.match(editor, /resumePendingEdit/);
  assert.match(editor, /savePendingEdit\(session\.user\.id, pending\)/);
  assert.match(editor, /provider_submission_unknown\|submission_transport_unknown/);
  assert.match(editor, /clearPendingEdit\(session\.user\.id\)/);
});
