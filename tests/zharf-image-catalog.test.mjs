import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/zharf-image-api.ts", import.meta.url), "utf8");
const index = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");

test("Zharf image catalog is read-only and uses the public live model endpoint", () => {
  assert.match(api, /action === "zharf_image_catalog"/);
  assert.match(index, /\["zharf_image_status", "zharf_image_history", "zharf_image_catalog"\]\.includes\(zharfImageGetAction\)/);
  assert.match(api, /BASE \+ "\/models"/);
  assert.match(api, /AbortSignal\.timeout\(15000\)/);
  assert.match(api, /prices_valid_until/);
  assert.doesNotMatch(api.slice(api.indexOf('if (action === "zharf_image_catalog")'), api.indexOf('const model = String(body?.model')), /ZHARF_API_KEY|armex_reserve_zharf_image_job|create_zharf_image/);
});

test("Zharf live image catalog exposes all twelve paid image models connected to LOKAL AI", () => {
  const names = [
    "GPT Image 2",
    "FLUX 3 Klein",
    "Recraft V4.1 Flash",
    "Seedream 5.0 Flash",
    "Qwen Image 2.1 Turbo",
    "GPT Image 2.5 Sunburst",
    "Grok Imagine Image 2.0",
    "Muse Image (image-to-image)",
    "Seedream V5.5 (image-to-image)",
    "Grok Imagine — Edit",
    "GPT Image 2.5 Sunburst (image-to-image)",
    "MiniMax H3 Image (image-to-image)",
  ];
  for (const name of names) assert.ok(api.includes(JSON.stringify(name)), `catalog allowlist missing ${name}`);
  assert.match(api, /requested\.has\(String\(item\.name \|\| ""\)\)/);
  assert.match(api, /Array\.isArray\(item\.operations\)/);
  assert.match(api, /available: item\.available !== false/);
});

test("live catalog failures fail closed without guessing a model or price", () => {
  assert.match(api, /فهرست زنده مدل‌ها موقتاً در دسترس نیست؛ قیمت یا شناسه‌ای حدس زده نشد/);
  assert.match(api, /return fail\("فهرست زنده مدل‌ها موقتاً در دسترس نیست؛ قیمت یا شناسه‌ای حدس زده نشد\.",503,cors\)/);
});
