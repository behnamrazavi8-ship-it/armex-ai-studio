import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");
const ui = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");
const publicApi = await readFile(new URL("../functions/api/image-pricing.js", import.meta.url), "utf8");
const publicUi = await readFile(new URL("../modules/image-editor/public-image-pricing.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("image edit pricing is resolved from the live Zharf catalog rather than stale hard-coded rates", () => {
  assert.match(api, /const providerZharf = config\.quality \? Number\(selectedTier\?\.zharf\) : Number\(pricing\.per_unit\)/);
  assert.match(api, /const inputImageZharf = Number\(pricing\.input_image \?\? 0\)/);
  assert.match(api, /const inputImagesIncluded = Number\(pricing\.input_images_included \?\? 0\)/);
  assert.match(api, /return \{ row, providerZharf, inputImageZharf, inputImagesIncluded \}/);
  assert.doesNotMatch(api, /IMAGE_EDIT_TARIFF_CHANGED/);
});

test("quote and actual edit reservation both use the same live catalog tariff plus the fixed 5000 toman margin", () => {
  assert.match(api, /const providerCostZharf = live\.providerZharf/);
  assert.match(api, /const providerCostZharf = resolved\.providerZharf/);
  assert.match(api, /price_toman: ceilToman\(providerCostZharf\) \+ 5000/);
  assert.match(api, /const finalToman = ceilToman\(providerCostZharf\) \+ 5000/);
  assert.match(api, /expectedPriceToman !== finalToman/);
  assert.match(ui, /expected_price_toman: liveEditQuote/);
});

test("image editor fetches an authenticated live quote and never displays stale hard-coded model prices", () => {
  assert.match(ui, /action: "zharf_image_edit_quote", model, input_count: inputCount/);
  assert.match(ui, /liveEditQuote = Number\(quote\.price_toman\)/);
  assert.match(ui, /quotedModel !== currentModel \|\| quotedInputCount !== currentCount/);
  assert.doesNotMatch(ui, /const EDIT_MODEL_RATES =/);
  assert.doesNotMatch(ui, /۱۰٬۰۴۳ تومان/);
});

test("public image-edit tariffs are live, use the same 5000 toman margin, and never expose provider costs", async () => {
  assert.match(publicApi, /https:\/\/platform\.zharf\.ai\/v1\/models\?include_unavailable=true/);
  assert.match(publicApi, /prices_valid_until/);
  assert.match(publicApi, /ceilToman\(providerCost\) \+ 5000/);
  assert.doesNotMatch(publicApi, /ZHARF_API_KEY|provider_cost_zharf|markup_toman/);
  assert.match(publicUi, /fetch\("\/api\/image-pricing"/);
  assert.match(publicUi, /قیمت زنده در دسترس نیست/);
  for (const model of ["muse-image-edit", "seedream-v5-5-edit", "grok-imagine-edit", "gpt-image-2-5-sunburst-edit", "minimax-h3-image-edit"]) {
    assert.ok(html.includes('data-image-edit-price="' + model + '"'));
  }
  assert.match(html, /public-image-pricing\.js\?v=1/);
  const editStart = html.indexOf("<strong>ویرایش تصویر</strong>");
  const editEnd = html.indexOf("</p>", editStart);
  const editSection = html.slice(editStart, editEnd);
  assert.doesNotMatch(editSection, /۱۰٬۰۴۳ تومان|۱۵٬۸۳۰ تومان|۱۲٬۵۶۶ تومان|۱۵٬۰۸۵ تومان|۲۰٬۱۲۸ تومان/);
});

test("public image-edit quote endpoint calculates live final prices without authentication or generation", async () => {
  const originalFetch = globalThis.fetch;
  const rows = [
    { id: "muse-image-edit", name: "Muse Image (image-to-image)", modality: "text->image", available: true, operations: ["edit"], supported_parameters: ["response_format"], pricing: { media_unit: "image", per_unit: 5.1056, input_image: 0, input_images_included: 1 } },
    { id: "seedream-v5-5-edit", name: "Seedream V5.5 (image-to-image)", modality: "text->image", available: true, operations: ["edit"], supported_parameters: ["response_format"], pricing: { media_unit: "image", per_unit: 7.670399, input_image: 0, input_images_included: 1 } },
    { id: "grok-imagine-edit", name: "Grok Imagine — Edit", modality: "text->image", available: true, operations: ["edit"], supported_parameters: ["response_format"], pricing: { media_unit: "image", per_unit: 7.6607, input_image: 0, input_images_included: 1 } },
    { id: "gpt-image-2-5-sunburst-edit", name: "GPT Image 2.5 Sunburst (image-to-image)", modality: "text->image", available: true, operations: ["edit"], supported_parameters: ["response_format"], pricing: { media_unit: "image", tiers: [{ resolution: "1K", quality: "low", unit: "image", zharf: 10.2112 }], input_image: 0, input_images_included: 1 } },
    { id: "minimax-h3-image-edit", name: "MiniMax H3 Image (image-to-image)", modality: "text->image", available: true, operations: ["edit"], supported_parameters: ["response_format"], pricing: { media_unit: "image", per_unit: 15.3168, input_image: 0, input_images_included: 1 } },
  ];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://platform.zharf.ai/v1/models?include_unavailable=true");
    assert.equal(init?.headers?.Authorization, undefined);
    return new Response(JSON.stringify({ data: rows, prices_valid_until: new Date(Date.now() + 60000).toISOString() }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const { onRequestGet } = await import("../functions/api/image-pricing.js");
    const response = await onRequestGet({ request: new Request("https://lokal-ai.net/api/image-pricing") });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.success, true);
    assert.deepEqual(result.prices.map((item) => item.price_toman), [10106, 12671, 12661, 15212, 20317]);
    assert.ok(result.prices.every((item) => item.available === true && item.input_count === 1));
    assert.ok(result.prices.every((item) => !("provider_cost_zharf" in item) && !("markup_toman" in item)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
