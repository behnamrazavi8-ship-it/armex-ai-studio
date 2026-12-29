/**
 * Canonical Zharf video catalog contract shared by Cloudflare Pages and Supabase Edge.
 * Keep provider parsing, availability, pricing, and model metadata in this module only.
 */
export const ZHARF_VIDEO_CATALOG_URL = "https://platform.zharf.ai/v1/models";
export const VIDEO_MARKUP_TOMAN = 10_000;
export const ALLOWED_VIDEO_MODELS = new Set([
  "longcat-distilled-text-to-video",
  "wan-3-0-text-to-video",
  "wan-3-0-image-to-video",
  "longcat-distilled-image-to-video",
  "longcat-image-to-video",
  "grok-imagine-video-edit",
  "flux-video-edit",
  "seedance-2-5-flash-text-to-video-basic",
  "seedance-2-5-flash-image-to-video-basic",
  "kling-v4-flash-text-to-video",
  "kling-v4-flash-image-to-video",
  "minimax-h3-hyper-text-to-video",
  "minimax-h3-hyper-image-to-video",
  "wan-2-7-pro-image-to-video",
  "gemini-omni-flash-1-1-video-edit",
  "seedance-2-5-video-edit",
  "seedance-2-6-text-to-video-basic",
  "seedance-2-6-edit-video-basic",
]);

export const objectRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : null;

export const rowsFrom = (payload) => {
  const root = objectRecord(payload);
  const rows = Array.isArray(payload) ? payload
    : Array.isArray(root?.data) ? root.data
    : Array.isArray(root?.models) ? root.models : [];
  return rows.map(objectRecord).filter(Boolean);
};

export const numericValues = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => Number(typeof item === "object" && item ? item.value : item))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= 120);
  }
  const row = objectRecord(value);
  for (const key of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[key])) {
      return row[key].map((item) => Number(typeof item === "object" && item ? item.value : item))
        .filter((n) => Number.isInteger(n) && n > 0 && n <= 120);
    }
  }
  const min = Number(row?.min ?? row?.minimum);
  const max = Number(row?.max ?? row?.maximum);
  const step = Number(row?.step ?? 1);
  if (Number.isInteger(min) && Number.isInteger(max) && Number.isInteger(step) &&
      min > 0 && max >= min && max <= 120 && step > 0) {
    const values = [];
    for (let value = min; value <= max && values.length <= 120; value += step) values.push(value);
    return values;
  }
  return [];
};

export const allowedValues = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(typeof item === "object" && item ? item.value ?? item : item));
  }
  const row = objectRecord(value);
  for (const key of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[key])) {
      return row[key].map((item) => String(typeof item === "object" && item ? item.value ?? item : item));
    }
  }
  return [];
};

export const formatParam = (params, key) => {
  const raw = params?.[key];
  if (Array.isArray(raw)) return raw.map(String);
  const row = objectRecord(raw);
  for (const field of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[field])) {
      return row[field].map((item) => String(typeof item === "object" && item ? item.value ?? item : item));
    }
  }
  return [];
};

export const V2V_MODEL_IDS = new Set([
  "grok-imagine-video-edit",
  "flux-video-edit",
  "gemini-omni-flash-1-1-video-edit",
  "seedance-2-5-video-edit",
]);

// Retain this set for previously saved jobs whose provider model is no longer active.
export const HISTORICAL_V2V_MODEL_IDS = new Set([]);

export const modelType = (id, row = {}) => {
  const operations = Array.isArray(row?.operations) ? row.operations.map(String) : [];
  if (V2V_MODEL_IDS.has(id) || HISTORICAL_V2V_MODEL_IDS.has(id)) return "v2v";
  if (operations.includes("video-to-video")) return null;
  if (operations.includes("image-to-video")) return "i2v";
  if (operations.includes("text-to-video")) return "t2v";
  return id.includes("image-to-video") ? "i2v" : id.includes("text-to-video") ? "t2v" : null;
};

/** Fallback model contracts are centralized here and used only when the provider omits duration bounds. */
export const MODEL_REQUEST_CONTRACTS = Object.freeze({
  "longcat-distilled-text-to-video": { fixed_resolution: "720p", omit_resolution_parameter: true },
  "flux-video-edit": { omit_resolution_parameter: true, allow_missing_params: true, display_resolution: "وابسته به ویدئوی ورودی · حداکثر 720p" },
});

export const providerResolutionPayload = (modelId, resolution, modality) => {
  if (!resolution) return {};
  const requestContract = MODEL_REQUEST_CONTRACTS[modelId];
  if ((modality === "t2v" || modality === "v2v") && requestContract?.omit_resolution_parameter === true) return {};
  return { resolution };
};

/**
 * Build the exact V2V body accepted by each Zharf model adapter.
 * Gemini, Seedance and FLUX declare the source field as "video"; Grok declares "video_url".
 * Never send UI-only duration/audio fields unless the model contract exposes them.
 */
export const buildV2VProviderPayload = ({
  modelId, prompt, videoUrl, resolution, audio, includeAudio = false,
}) => {
  if (!V2V_MODEL_IDS.has(modelId)) throw new Error("V2V_MODEL_CONTRACT_UNSUPPORTED");
  if (typeof prompt !== "string" || !prompt.trim() || typeof videoUrl !== "string" ||
      !/^https:\/\//i.test(videoUrl)) throw new Error("V2V_PROVIDER_INPUT_INVALID");
  const base = { model: modelId, prompt };
  if (modelId !== "grok-imagine-video-edit") {
    return {
      ...base,
      video: videoUrl,
      ...providerResolutionPayload(modelId, resolution, "v2v"),
      ...(includeAudio ? { audio: audio !== false } : {}),
    };
  }
  return {
    ...base,
    video_url: videoUrl,
    ...providerResolutionPayload(modelId, resolution, "v2v"),
    ...(includeAudio ? { audio: audio !== false } : {}),
  };
};

export const MODEL_DURATION_BOUNDS = Object.freeze({
  "longcat-distilled-text-to-video": { min: 5, max: 30 },
  "longcat-distilled-image-to-video": { min: 5, max: 30 },
  "longcat-image-to-video": { min: 5, max: 30 },
  "wan-3-0-text-to-video": { min: 2, max: 30 },
  "wan-3-0-image-to-video": { min: 2, max: 30 },
  "grok-imagine-video-edit": { min: 1, max: 8 },
  "flux-video-edit": { min: 1, max: 15 },
  "seedance-2-5-flash-text-to-video-basic": { min: 4, max: 30 },
  "seedance-2-5-flash-image-to-video-basic": { min: 4, max: 30 },
  "kling-v4-flash-text-to-video": { min: 3, max: 20 },
  "kling-v4-flash-image-to-video": { min: 3, max: 20 },
  "minimax-h3-hyper-text-to-video": { min: 4, max: 15 },
  "minimax-h3-hyper-image-to-video": { min: 4, max: 15 },
  "wan-2-7-pro-image-to-video": { min: 5, max: 15 },
});

export const V2V_SOURCE_DURATION_BOUNDS = Object.freeze({
  "grok-imagine-video-edit": { min: null, max: 8 },
  "flux-video-edit": { min: null, max: 15 },
  "gemini-omni-flash-1-1-video-edit": { min: null, max: 10 },
  "seedance-2-5-video-edit": { min: 4, max: 30 },
});

export const durationBoundsForModel = (modelId, row = {}) => {
  const sourceBounds = V2V_SOURCE_DURATION_BOUNDS[modelId];
  if (sourceBounds) return { min: sourceBounds.min ?? 1, max: sourceBounds.max, values: [], source: "verified_v2v_source_duration" };
  const params = objectRecord(row?.params) || {};
  const declared = numericValues(params.duration_seconds ?? params.duration);
  if (declared.length) return {
    min: Math.min(...declared), max: Math.max(...declared), values: declared, source: "provider_params",
  };
  const durationPricing = row?.pricing?.media_price_by_duration;
  const priced = Array.isArray(durationPricing)
    ? durationPricing.map((item) => Number(item?.seconds ?? item?.duration_seconds ?? item?.duration_sec))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= 120)
    : objectRecord(durationPricing)
      ? Object.keys(durationPricing).map((key) => Number(key.replace(/s$/i, "")))
        .filter((n) => Number.isInteger(n) && n > 0 && n <= 120)
      : [];
  if (priced.length) return {
    min: Math.min(...priced), max: Math.max(...priced), values: priced, source: "provider_pricing",
  };
  const fallback = MODEL_DURATION_BOUNDS[modelId];
  return fallback ? { ...fallback, values: [], source: "central_model_contract" } : null;
};

// Decimal arithmetic is performed with BigInt; the final amount is rounded up once to whole toman.
export const ceilDecimalProduct = (value, numerator, denominator = 1) => {
  const match = String(value).trim().toLowerCase()
    .match(/^([+]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);
  if (!match || !Number.isSafeInteger(numerator) || numerator < 0 ||
      !Number.isSafeInteger(denominator) || denominator <= 0) return null;
  let digits = BigInt((match[2] + (match[3] || "")) || "0");
  let scale = (match[3] || "").length - Number(match[4] || 0);
  if (scale < 0) { digits *= 10n ** BigInt(-scale); scale = 0; }
  const top = digits * BigInt(numerator);
  const bottom = (10n ** BigInt(scale)) * BigInt(denominator);
  const result = (top + bottom - 1n) / bottom;
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
};

export const costFor = (pricing, duration, resolution = "") => {
  const resolutionRows = Array.isArray(pricing?.media_price_by_resolution)
    ? pricing.media_price_by_resolution : null;
  if (resolutionRows?.length) {
    const row = resolutionRows.map(objectRecord)
      .find((item) => String(item?.resolution || "").toLowerCase() === String(resolution).toLowerCase());
    if (!row) return null;
    const rawRate = row.per_second_zharf ?? row.per_second;
    const rate = Number(rawRate);
    return Number.isFinite(rate) && rate >= 0 ? ceilDecimalProduct(rawRate, duration * 1000) : null;
  }
  const durationPrices = pricing?.media_price_by_duration;
  if (Array.isArray(durationPrices)) {
    const row = durationPrices.map(objectRecord).find((item) =>
      Number(item?.seconds ?? item?.duration_seconds ?? item?.duration_sec) === duration
    );
    if (!row) return null;
    const raw = row.per_clip_zharf ?? row.price_zharf ?? row.per_unit ?? row.price;
    const amount = Number(raw);
    return Number.isFinite(amount) && amount >= 0 ? ceilDecimalProduct(raw, 1000) : null;
  }
  const byDuration = objectRecord(durationPrices);
  if (byDuration) {
    const raw = byDuration[String(duration)] ?? byDuration[duration + "s"];
    const amount = Number(raw);
    return Number.isFinite(amount) && amount >= 0 ? ceilDecimalProduct(raw, 1000) : null;
  }
  const unit = String(pricing?.media_unit || "").toLowerCase();
  const amount = Number(pricing?.per_unit);
  if (!Number.isFinite(amount) || amount < 0) return null;
  if (unit === "second") return ceilDecimalProduct(pricing.per_unit, duration * 1000);
  if (unit === "minute") return ceilDecimalProduct(pricing.per_unit, duration * 1000, 60);
  if (unit === "job") return ceilDecimalProduct(pricing.per_unit, 1000);
  return null;
};

// Explicit, audited legacy tariff exception. Keep it centralized until Zharf's live tier
// is confirmed to match the wallet-ledger amount; never duplicate this override elsewhere.
export const providerCostForModel = (model, pricing, duration, resolution = "") => {
  const baseCost = model === "longcat-distilled-text-to-video" && duration === 5
    ? 26_714
    : costFor(pricing, duration, resolution || MODEL_REQUEST_CONTRACTS[model]?.fixed_resolution || "");
  // Recent V2V provider estimates exceeded the corresponding live catalog cost.
  // Apply a model-only 1.8x provider-cost safety factor to active FLUX and Grok V2V
  // before the standard 10,000 toman margin. The accepted-quote guard remains authoritative.
  return (model === "flux-video-edit" ||
      model === "grok-imagine-video-edit") && baseCost !== null
    ? ceilDecimalProduct(baseCost, 18, 10)
    : baseCost;
};

export const catalogFreshness = (root, now = Date.now()) => {
  const raw = typeof root?.prices_valid_until === "string" ? root.prices_valid_until : "";
  const timestamp = raw ? Date.parse(raw) : NaN;
  if (!Number.isFinite(timestamp)) return { ok: false, state: "unknown", validUntil: null };
  if (timestamp <= now) return { ok: false, state: "expired", validUntil: raw };
  return { ok: true, state: "fresh", validUntil: raw };
};

export const normalizeVideoCatalog = (payload, now = Date.now()) => {
  const root = objectRecord(payload);
  const models = rowsFrom(payload).filter((row) => ALLOWED_VIDEO_MODELS.has(String(row.id || "")));
  if (!root || !models.length) throw new Error("CATALOG_SCHEMA_INVALID");
  const freshness = catalogFreshness(root, now);
  return {
    root,
    models,
    fetched_at: new Date(now).toISOString(),
    prices_valid_until: freshness.validUntil,
    freshness: freshness.state,
    price_catalog_valid: freshness.ok,
  };
};

export const fetchZharfVideoCatalog = async ({ fetchImpl = fetch, timeoutMs = 12000, attempts = 3 } = {}) => {
  let lastError = null;
  const maxAttempts = Math.max(1, Math.min(3, Number.isInteger(attempts) ? attempts : 3));
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(ZHARF_VIDEO_CATALOG_URL + "?include_unavailable=true", {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = new Error("CATALOG_UNAVAILABLE_HTTP_" + response.status);
        if (response.status < 500 && response.status !== 429) throw error;
        lastError = error;
      } else {
        const payload = await response.json();
        return normalizeVideoCatalog(payload);
      }
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "";
      const httpStatus = Number(message.match(/^CATALOG_UNAVAILABLE_HTTP_(\d{3})$/)?.[1] || 0);
      if ((httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429) ||
          /CATALOG_SCHEMA_INVALID|CATALOG_PRICES_EXPIRED|CATALOG_PRICE_VALIDITY_UNKNOWN/.test(message)) throw error;
    } finally {
      clearTimeout(timer);
    }
    if (attempt + 1 < maxAttempts) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("CATALOG_UNAVAILABLE");
};

export const requireFreshVideoCatalog = (catalog) => {
  if (!catalog?.price_catalog_valid) {
    throw new Error(catalog?.freshness === "expired" ? "CATALOG_PRICES_EXPIRED" : "CATALOG_PRICE_VALIDITY_UNKNOWN");
  }
  return catalog;
};

export const findAvailableVideoModel = (catalog, modelId) => {
  requireFreshVideoCatalog(catalog);
  if (!ALLOWED_VIDEO_MODELS.has(modelId)) throw new Error("MODEL_NOT_ALLOW_LISTED");
  const row = catalog.models.find((item) => String(item.id || "") === modelId);
  if (!row) throw new Error("MODEL_NOT_IN_CATALOG");
  if (row.available !== true) {
    throw new Error(row.available === false ? "MODEL_UNAVAILABLE" : "MODEL_AVAILABILITY_UNKNOWN");
  }
  const contract = MODEL_REQUEST_CONTRACTS[modelId];
  if ((!objectRecord(row.params) && contract?.allow_missing_params !== true) || !objectRecord(row.pricing)) {
    throw new Error("MODEL_SCHEMA_INCOMPLETE");
  }
  return row;
};

export const validateVideoSelection = (row, selection) => {
  const params = objectRecord(row?.params) || {};
  const duration = Number(selection?.duration_seconds);
  if (!Number.isInteger(duration) || duration <= 0) return { ok: false, code: "DURATION_INVALID" };
  const bounds = durationBoundsForModel(String(row?.id || ""), row);
  if (!bounds || duration < bounds.min || duration > bounds.max ||
      (bounds.values.length > 0 && !bounds.values.includes(duration))) {
    return { ok: false, code: "DURATION_UNSUPPORTED" };
  }
  const requiredNames = Array.isArray(params.required) ? params.required.map(String) : [];
  for (const [key, value] of [
    ["aspect_ratio", selection?.aspect_ratio],
    ["resolution", selection?.resolution],
    ["audio", selection?.audio],
  ]) {
    const schema = params[key];
    const fixedResolution = key === "resolution" ? MODEL_REQUEST_CONTRACTS[String(row?.id || "")]?.fixed_resolution : null;
    const options = fixedResolution ? [fixedResolution] : allowedValues(schema);
    const requiredByMode = key === "audio" && selection?.require_audio === true;
    const required = objectRecord(schema)?.required === true || requiredNames.includes(key) || requiredByMode;
    if (required && !options.length) return { ok: false, code: "PARAMETER_SCHEMA_INCOMPLETE", parameter: key };
    const selectionRequired = key === "audio" ? required : required || options.length > 0;
    if (options.length && (selectionRequired || value != null && value !== "") &&
        (value == null || value === "" || !options.includes(String(value)))) {
      return { ok: false, code: "PARAMETER_UNSUPPORTED", parameter: key };
    }
  }
  return { ok: true };
};

export const buildPublicVideoCatalog = (catalog) => {
  requireFreshVideoCatalog(catalog);
  const models = catalog.models.filter((row) => row.available === true).map((row) => {
    const id = String(row.id);
    const type = modelType(id, row);
    if (!type) return null;
    const params = objectRecord(row.params) || {};
    const pricing = objectRecord(row.pricing) || {};
    const durationBounds = durationBoundsForModel(id, row);
    const durations = durationBounds
      ? durationBounds.values.length ? durationBounds.values
        : Array.from({ length: durationBounds.max - durationBounds.min + 1 }, (_, index) => durationBounds.min + index)
      : [];
    const providerResolutions = formatParam(params, "resolution");
    const fixedResolution = MODEL_REQUEST_CONTRACTS[id]?.fixed_resolution || "";
    const resolutions = fixedResolution ? [fixedResolution] : providerResolutions.length
      ? providerResolutions
      : MODEL_REQUEST_CONTRACTS[id]?.display_resolution ? [MODEL_REQUEST_CONTRACTS[id].display_resolution] : [];
    const defaultResolution = resolutions[0] || "";
    const quotes = durations.map((duration) => {
      const providerCost = providerCostForModel(id, pricing, duration, defaultResolution);
      return providerCost == null ? null : {
        duration_seconds: duration,
        price_toman: providerCost + VIDEO_MARKUP_TOMAN,
      };
    }).filter(Boolean);
    const resolutionRates = Array.isArray(pricing.media_price_by_resolution) && pricing.media_price_by_resolution.length
      ? pricing.media_price_by_resolution.map((rate) => {
        const resolution = String(rate?.resolution || "");
        const pricesByDuration = durations.map((duration) => {
          const providerCost = resolution ? providerCostForModel(id, pricing, duration, resolution) : null;
          return providerCost == null ? null : {
            duration_seconds: duration,
            price_toman: providerCost + VIDEO_MARKUP_TOMAN,
          };
        }).filter(Boolean);
        return { resolution, prices_by_duration: pricesByDuration };
      }).filter((rate) => rate.resolution && rate.prices_by_duration.length)
      : type === "v2v" && MODEL_REQUEST_CONTRACTS[id]?.display_resolution
        ? [{
          resolution: MODEL_REQUEST_CONTRACTS[id].display_resolution,
          prices_by_duration: durations.map((duration) => {
            const providerCost = providerCostForModel(id, pricing, duration);
            return providerCost == null ? null : {
              duration_seconds: duration,
              price_toman: providerCost + VIDEO_MARKUP_TOMAN,
            };
          }).filter(Boolean),
        }].filter((rate) => rate.prices_by_duration.length)
        : [];
    return {
      id,
      type,
      name: String(row.name || row.title || id),
      description: String(row.description || ""),
      available: true,
      durations: quotes,
      aspect_ratios: formatParam(params, "aspect_ratio"),
      resolutions,
      resolution_rates: resolutionRates,
      audio_options: formatParam(params, "audio"),
      source_duration_min_seconds: type === "v2v" ? (V2V_SOURCE_DURATION_BOUNDS[id] ? V2V_SOURCE_DURATION_BOUNDS[id].min : durationBounds?.min ?? null) : null,
      source_duration_max_seconds: type === "v2v" ? (V2V_SOURCE_DURATION_BOUNDS[id] ? V2V_SOURCE_DURATION_BOUNDS[id].max : durationBounds?.max ?? null) : null,
      params,
    };
  }).filter((row) => row && (row.type === "v2v" ? row.resolution_rates.length > 0 : row.durations.length > 0));
  if (!models.length) throw new Error("NO_AVAILABLE_VIDEO_MODELS");
  return {
    success: true,
    currency: "TOMAN",
    prices_valid_until: catalog.prices_valid_until,
    fetched_at: catalog.fetched_at,
    models,
  };
};
