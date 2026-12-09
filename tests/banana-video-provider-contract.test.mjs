import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/armex-api/banana-video-provider.ts", import.meta.url), "utf8");
const docs = await readFile(new URL("../docs/banana-video/README.md", import.meta.url), "utf8");

assert.match(source, /https:\/\/api\.bananaai\.ir\/api\/v1/);
assert.match(source, /\/videos\/generations/);
assert.match(source, /\/videos\/image-to-video/);
assert.match(source, /\/tasks\//);
assert.match(source, /Idempotency-Key/);
assert.match(source, /BANANA_API_KEY/);
assert.match(source, /reference_video_urls/);
assert.match(source, /reference_video_duration_seconds/);
assert.match(source, /aspect_ratio = "adaptive"/);
assert.match(source, /"seedance-2-mini": \{ min: 4, max: 15 \}/);
assert.match(source, /"seedance-2-5": \{ min: 4, max: 30 \}/);
assert.match(source, /"wan-3": \{ min: 2, max: 30 \}/);
assert.match(source, /exact: \[4, 6, 8\]/);
assert.match(source, /BANANA_T2V_MODEL_NOT_ALLOWED/);
assert.match(source, /BANANA_V2V_MODEL_NOT_ALLOWED/);
assert.match(source, /BANANA_V2V_REQUIRES_ONE_REFERENCE_VIDEO/);
assert.match(source, /BANANA_INVALID_REFERENCE_VIDEO_DURATION/);
assert.match(source, /BANANA_V2V_DURATION_IS_SOURCE_DERIVED/);
assert.match(source, /BANANA_INVALID_IDEMPOTENCY_KEY/);
assert.match(source, /BANANA_PROVIDER_TIMEOUT/);
assert.match(docs, /WAN 2\.2 \/ I2V/);
assert.match(docs, /4–15 seconds/);
assert.match(docs, /4–30 seconds/);
assert.match(docs, /output duration is derived from the source clip/i);
assert.match(docs, /20\.8 credits\/second/);
assert.match(docs, /Do not reuse the Alpha-specific/);
assert.match(docs, /No live generation/);
assert.doesNotMatch(source, /console\.(log|info|warn).*apiKey/i);

console.log("Banana video provider contract tests passed.");
