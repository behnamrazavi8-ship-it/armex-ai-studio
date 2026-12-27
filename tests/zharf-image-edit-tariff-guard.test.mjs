import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");
const ui = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");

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
  assert.doesNotMatch(ui, /Muse Image · ۱۰٬۰۴۳ تومان/);
});
