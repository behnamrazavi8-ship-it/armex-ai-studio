import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_VIDEO_MODELS,
  V2V_MODEL_IDS,
  HISTORICAL_V2V_MODEL_IDS,
  buildV2VProviderPayload,
  buildPublicVideoCatalog,
  catalogFreshness,
  costFor,
  fetchZharfVideoCatalog,
  findAvailableVideoModel,
  normalizeVideoCatalog,
  providerCostForModel,
  providerResolutionPayload,
  durationBoundsForModel,
  validateVideoSelection,
  modelType,
} from "../supabase/functions/_shared/zharf-video-catalog.js";

const future = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();
const fixture = (overrides = {}) => ({
  prices_valid_until: future(),
  data: [{
    id: "wan-3-0-text-to-video",
    name: "WAN 3.0 T2V",
    available: true,
    params: {
      duration_seconds: { enum: [2, 5] },
      aspect_ratio: { enum: ["16:9"], required: true },
      resolution: { enum: ["720p"], required: true },
    },
    pricing: {
      media_price_by_resolution: [{ resolution: "720p", per_second_zharf: "0.001" }],
    },
  }],
  ...overrides,
});

test("canonical catalog requests unavailable models and normalizes provider availability", async () => {
  let requested = "";
  const result = await fetchZharfVideoCatalog({
    fetchImpl: async (url) => {
      requested = String(url);
      return Response.json(fixture());
    },
  });
  assert.match(requested, /include_unavailable=true/);
  assert.equal(result.freshness, "fresh");
  assert.equal(result.models[0].available, true);
});

test("expired or missing tariff validity is rejected closed", () => {
  assert.equal(catalogFreshness({ prices_valid_until: "2000-01-01T00:00:00Z" }).state, "expired");
  assert.equal(catalogFreshness({}).state, "unknown");
  const expired = normalizeVideoCatalog(fixture({ prices_valid_until: "2000-01-01T00:00:00Z" }));
  assert.throws(() => buildPublicVideoCatalog(expired), /CATALOG_PRICES_EXPIRED/);
});

test("unavailable and unknown-availability models cannot be quoted", () => {
  const unavailable = normalizeVideoCatalog(fixture({
    data: [{ ...fixture().data[0], available: false }],
  }));
  assert.throws(() => findAvailableVideoModel(unavailable, "wan-3-0-text-to-video"), /MODEL_UNAVAILABLE/);
  const unknown = normalizeVideoCatalog(fixture({
    data: [{ ...fixture().data[0], available: undefined }],
  }));
  assert.throws(() => findAvailableVideoModel(unknown, "wan-3-0-text-to-video"), /MODEL_AVAILABILITY_UNKNOWN/);
});

test("one shared parameter validator enforces the same catalog selection contract", () => {
  const catalog = normalizeVideoCatalog(fixture());
  const model = findAvailableVideoModel(catalog, "wan-3-0-text-to-video");
  assert.equal(validateVideoSelection(model, {
    duration_seconds: 2, aspect_ratio: "16:9", resolution: "720p",
  }).ok, true);
  assert.equal(validateVideoSelection(model, {
    duration_seconds: 2, aspect_ratio: "16:9",
  }).code, "PARAMETER_UNSUPPORTED");
  assert.equal(validateVideoSelection(model, {
    duration_seconds: 9, aspect_ratio: "16:9", resolution: "720p",
  }).code, "DURATION_UNSUPPORTED");
});

test("fixed-resolution and provider payload rules are centralized by model", () => {
  assert.deepEqual(providerResolutionPayload("longcat-distilled-text-to-video", "720p", "t2v"), {});
  assert.deepEqual(providerResolutionPayload("wan-3-0-text-to-video", "720p", "t2v"), { resolution: "720p" });
  assert.deepEqual(providerResolutionPayload("grok-imagine-video-edit", "720p", "v2v"), { resolution: "720p" });
  assert.deepEqual(providerResolutionPayload("flux-video-edit", "وابسته به ویدئوی ورودی · حداکثر 720p", "v2v"), {});
  assert.equal(providerCostForModel("longcat-distilled-text-to-video", {
    media_price_by_resolution: [{ resolution: "720p", per_second_zharf: "0.001" }],
  }, 10), 10);
  const longcatCatalog = normalizeVideoCatalog(fixture({
    data: [{
      id: "longcat-distilled-text-to-video",
      available: true,
      params: { duration_seconds: { min: 5, max: 30 }, resolution: { enum: ["480p", "720p"] } },
      pricing: { media_price_by_resolution: [{ resolution: "720p", per_second_zharf: "0.001" }] },
    }],
  }));
  const longcat = findAvailableVideoModel(longcatCatalog, "longcat-distilled-text-to-video");
  assert.deepEqual(buildPublicVideoCatalog(longcatCatalog).models[0].resolutions, ["720p"]);
  const longcatPublic = buildPublicVideoCatalog(longcatCatalog).models[0];
  assert.equal(longcatPublic.resolution_rates[0].prices_by_duration.find((row) => row.duration_seconds === 5).price_toman, 36714);
  assert.equal(validateVideoSelection(longcat, { duration_seconds: 10, resolution: "480p" }).code, "PARAMETER_UNSUPPORTED");
  assert.equal(validateVideoSelection(longcat, { duration_seconds: 10, resolution: "720p" }).ok, true);
  const catalog = normalizeVideoCatalog(fixture({
    data: [{
      id: "grok-imagine-video-edit",
      available: true,
      operations: ["video-to-video"],
      params: { resolution: ["720p"] },
      pricing: { media_price_by_resolution: [{ resolution: "720p", per_second_zharf: "0.001" }] },
    }],
  }));
  const result = buildPublicVideoCatalog(catalog);
  assert.equal(result.models[0].source_duration_min_seconds, null);
  assert.equal(result.models[0].source_duration_max_seconds, 8);
});

test("FLUX Video Edit uses source-derived resolution and per-second pricing", () => {
  const pricing = { media_price_by_resolution: [], media_unit: "second", per_unit: "0.001" };
  assert.equal(costFor(pricing, 6), 6);
  const catalog = normalizeVideoCatalog(fixture({ data: [{
    id: "flux-video-edit", available: true, operations: ["video-to-video"],
    params: {}, pricing,
  }] }));
  const model = findAvailableVideoModel(catalog, "flux-video-edit");
  const publicModel = buildPublicVideoCatalog(catalog).models[0];
  assert.equal(validateVideoSelection(model, {
    duration_seconds: 6, resolution: "وابسته به ویدئوی ورودی · حداکثر 720p",
  }).ok, true);
  assert.equal(publicModel.source_duration_min_seconds, null);
  assert.equal(publicModel.source_duration_max_seconds, 15);
  assert.deepEqual(publicModel.resolutions, ["وابسته به ویدئوی ورودی · حداکثر 720p"]);
  assert.equal(publicModel.resolution_rates[0].prices_by_duration.find((row) => row.duration_seconds === 6).price_toman, 10011);
});

test("only previously audited FLUX and Grok V2V adapters use the 1.8x supplier-cost safety factor", () => {
  const pricing = { media_unit: "second", per_unit: "0.001" };
  assert.equal(providerCostForModel("flux-video-edit", pricing, 4), 8);
  assert.equal(providerCostForModel("grok-imagine-video-edit", pricing, 4), 8);
  assert.equal(providerCostForModel("gemini-omni-flash-1-1-video-edit", pricing, 4), 4);
  assert.equal(providerCostForModel("seedance-2-5-video-edit", pricing, 4), 4);
  assert.equal(providerCostForModel("wan-3-0-text-to-video", pricing, 4), 4);
  assert.equal(providerCostForModel("kling-v4-flash-text-to-video", pricing, 4), 4);
});

test("decimal pricing and the audited LongCat tariff exception have one shared resolver", () => {
  assert.equal(costFor({ media_unit: "second", per_unit: "0.001" }, 5), 5);
  assert.equal(providerCostForModel("longcat-distilled-text-to-video", {}, 5), 26714);
  assert.equal(providerCostForModel("wan-3-0-text-to-video", {
    media_unit: "second", per_unit: "0.001",
  }, 5), 5);
});

test("public catalog publishes only available models and adds the configured margin", () => {
  const payload = fixture({
    data: [
      ...fixture().data,
      { ...fixture().data[0], id: "wan-3-0-image-to-video", available: false },
    ],
  });
  const result = buildPublicVideoCatalog(normalizeVideoCatalog(payload));
  assert.deepEqual(result.models.map((row) => row.id), ["wan-3-0-text-to-video"]);
  assert.equal(result.models[0].durations[0].price_toman, 10002);
  assert.equal(result.models[0].available, true);
});

test("Gemini Omni and Seedance 2.5 V2V are active only with provider-declared video input", () => {
  const gemini = "gemini-omni-flash-1-1-video-edit";
  const seedance = "seedance-2-5-video-edit";
  for (const id of [gemini, seedance, "grok-imagine-video-edit", "flux-video-edit"]) {
    assert.equal(modelType(id), "v2v");
    assert.equal(ALLOWED_VIDEO_MODELS.has(id), true);
    assert.equal(V2V_MODEL_IDS.has(id), true);
    assert.equal(HISTORICAL_V2V_MODEL_IDS.has(id), false);
  }
  assert.deepEqual(buildV2VProviderPayload({
    modelId: gemini, prompt: "Edit the source video", videoUrl: "https://storage.example/source.mp4", resolution: "720p",
  }), { model: gemini, prompt: "Edit the source video", video: "https://storage.example/source.mp4", resolution: "720p" });
  assert.deepEqual(buildV2VProviderPayload({
    modelId: seedance, prompt: "Remove the sign", videoUrl: "https://storage.example/source.mp4", resolution: "1080p", audio: false, includeAudio: true,
  }), { model: seedance, prompt: "Remove the sign", video: "https://storage.example/source.mp4", resolution: "1080p", audio: false });
  assert.deepEqual(buildV2VProviderPayload({
    modelId: "grok-imagine-video-edit", prompt: "Edit the source video", videoUrl: "https://storage.example/source.mp4", resolution: "720p",
  }), { model: "grok-imagine-video-edit", prompt: "Edit the source video", video_url: "https://storage.example/source.mp4", resolution: "720p" });
  assert.equal(modelType("seedance-2-6-edit-video-basic", { operations: ["text-to-video"] }), "t2v");
  assert.equal(ALLOWED_VIDEO_MODELS.has("seedance-2-6-edit-video-basic"), false);
  assert.equal(ALLOWED_VIDEO_MODELS.has("seedance-2-6-text-to-video-basic"), true);
});

test("V2V source-duration contracts honor Gemini and Seedance input limits", () => {
  assert.deepEqual(durationBoundsForModel("gemini-omni-flash-1-1-video-edit"), {
    min: 1, max: 10, values: [], source: "verified_v2v_source_duration",
  });
  assert.deepEqual(durationBoundsForModel("seedance-2-5-video-edit"), {
    min: 4, max: 30, values: [], source: "verified_v2v_source_duration",
  });
  const seedance = normalizeVideoCatalog(fixture({ data: [{
    id: "seedance-2-5-video-edit", available: true, operations: ["video-to-video"],
    params: { resolution: { values: ["480p", "720p", "1080p"] }, audio: { values: [true, false] } },
    pricing: { media_unit: "second", per_unit: "83.3232", media_price_by_resolution: [
      { resolution: "480p", per_second_zharf: "35.4073" },
      { resolution: "720p", per_second_zharf: "83.3232" },
      { resolution: "1080p", per_second_zharf: "200.5984" },
    ] },
  }] }));
  const publicModel = buildPublicVideoCatalog(seedance).models[0];
  assert.equal(publicModel.source_duration_min_seconds, 4);
  assert.equal(publicModel.source_duration_max_seconds, 30);
  assert.deepEqual(publicModel.resolutions, ["480p", "720p", "1080p"]);
  assert.equal(publicModel.resolution_rates.find(x => x.resolution === "480p").prices_by_duration.find(x => x.duration_seconds === 4).price_toman, 151630);
  assert.equal(publicModel.resolution_rates.find(x => x.resolution === "720p").prices_by_duration.find(x => x.duration_seconds === 30).price_toman, 2509696);
});
test("Seedance 2.6 Text-to-Video exposes only its declared durations, resolutions and audio option", () => {
  const id = "seedance-2-6-text-to-video-basic";
  const catalog = normalizeVideoCatalog(fixture({ data: [{
    id, available: true, operations: ["text-to-video"],
    params: {
      duration_seconds: { type: "integer", values: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30] },
      resolution: { values: ["720p", "1080p", "4k"] },
      aspect_ratio: { values: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] },
      audio: { values: [true, false] },
    },
    pricing: { media_unit: "second", per_unit: "77.8602", media_price_by_resolution: [
      { resolution: "720p", per_second_zharf: "77.8602" },
      { resolution: "1080p", per_second_zharf: "192.2253" },
      { resolution: "4k", per_second_zharf: "310.1643" },
    ] },
  }] }));
  const row = findAvailableVideoModel(catalog, id);
  const publicModel = buildPublicVideoCatalog(catalog).models[0];
  assert.equal(modelType(id, row), "t2v");
  assert.deepEqual(publicModel.durations.map(x => x.duration_seconds), Array.from({ length: 27 }, (_, i) => i + 4));
  assert.deepEqual(publicModel.resolutions, ["720p", "1080p", "4k"]);
  assert.deepEqual(publicModel.audio_options, ["true", "false"]);
  assert.equal(publicModel.resolution_rates[0].prices_by_duration[0].price_toman, 321441);
  assert.equal(validateVideoSelection(row, { duration_seconds: 4, resolution: "720p", aspect_ratio: "16:9", audio: true }).ok, true);
});
