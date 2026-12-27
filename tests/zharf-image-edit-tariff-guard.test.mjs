import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");

test("Seedream V5.5 preflight validates the live provider tariff against the tariff used for billing", () => {
  assert.match(api, /billingProviderZharf:\s*10\.83/);
  assert.match(api, /billingInputImagesIncluded:\s*1/);
  assert.match(api, /const expectedProviderZharf = config\.billingProviderZharf \?\? config\.providerZharf/);
  assert.match(api, /const expectedImagesIncluded = config\.billingInputImagesIncluded \?\? config\.inputImagesIncluded/);
  assert.match(api, /Math\.abs\(catalogPrice - expectedProviderZharf\)/);
  assert.match(api, /catalogImagesIncluded !== expectedImagesIncluded/);
});

test("Seedream V5.5 user quote still derives the final price from the approved billing tariff plus fixed margin", () => {
  assert.match(api, /const providerCostZharf = \(config\.billingProviderZharf \?\? config\.providerZharf\)/);
  assert.match(api, /price_toman: ceilToman\(providerCostZharf\) \+ 5000/);
});
