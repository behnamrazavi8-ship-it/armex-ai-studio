const CATALOG_URL = "https://platform.zharf.ai/v1/models";
const MARKUP_TOMAN = 10000;
const MODELS = new Set([
  "longcat-distilled-text-to-video",
  "wan-3-0-text-to-video",
  "wan-3-0-image-to-video",
  "longcat-distilled-image-to-video",
  "longcat-image-to-video",
  "seedance-2-5-video-edit",
  "seedance-2-5-flash-text-to-video-basic",
  "seedance-2-5-flash-image-to-video-basic",
  "kling-v4-flash-text-to-video",
  "kling-v4-flash-image-to-video",
  "minimax-h3-hyper-text-to-video",
  "minimax-h3-hyper-image-to-video",
  "wan-2-7-pro-image-to-video",
]);

const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null;
// Convert a non-negative decimal amount to whole toman without binary-float rounding.
const ceilDecimalProduct = (value, numerator, denominator = 1) => {
  const match = String(value).trim().toLowerCase().match(/^([+]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);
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
const rowsFrom = (payload) => {
  if (Array.isArray(payload)) return payload.map(object).filter(Boolean);
  const root = object(payload);
  const rows = Array.isArray(root?.data) ? root.data : Array.isArray(root?.models) ? root.models : [];
  return rows.map(object).filter(Boolean);
};
const numericValues = (value) => {
  if (Array.isArray(value)) return value.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 120);
  const row = object(value);
  for (const key of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[key])) return row[key].map((item) => Number(typeof item === "object" ? item.value : item)).filter((n) => Number.isInteger(n) && n > 0 && n <= 120);
  }
  const min = Number(row?.min ?? row?.minimum);
  const max = Number(row?.max ?? row?.maximum);
  const step = Number(row?.step ?? 1);
  if (Number.isInteger(min) && Number.isInteger(max) && Number.isInteger(step) && min > 0 && max >= min && max <= 120 && step > 0) {
    const values = [];
    for (let value = min; value <= max && values.length <= 120; value += step) values.push(value);
    return values;
  }
  return [];
};
const formatParam = (params, key) => {
  const raw = params?.[key];
  if (Array.isArray(raw)) return raw.map(String);
  const row = object(raw);
  for (const field of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[field])) return row[field].map((item) => String(typeof item === "object" ? item.value : item));
  }
  return [];
};
const costFor = (pricing, duration, resolution = "") => {
  const hasResolutionPricing = Array.isArray(pricing?.media_price_by_resolution);
  const byResolution = hasResolutionPricing
    ? pricing.media_price_by_resolution.find((row) => String(row?.resolution || "").toLowerCase() === String(resolution).toLowerCase())
    : null;
  if (hasResolutionPricing) {
    if (!byResolution) return null;
    const rawRate = byResolution.per_second_zharf ?? byResolution.per_second;
    const rate = Number(rawRate);
    return Number.isFinite(rate) && rate >= 0 ? ceilDecimalProduct(rawRate, duration * 1000) : null;
  }
  const durationPrices = pricing?.media_price_by_duration;
  if (Array.isArray(durationPrices)) {
    const row = durationPrices.find((item) =>
      Number(item?.seconds ?? item?.duration_seconds ?? item?.duration_sec) === duration
    );
    if (!row) return null;
    const raw = row.per_clip_zharf ?? row.price_zharf ?? row.per_unit ?? row.price;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? ceilDecimalProduct(raw, 1000) : null;
  }
  const byDuration = object(durationPrices);
  if (byDuration) {
    const raw = byDuration[String(duration)] ?? byDuration[duration + "s"];
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? ceilDecimalProduct(raw, 1000) : null;
  }
  const unitPrice = Number(pricing?.per_unit);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
  const unit = String(pricing?.media_unit || "").toLowerCase();
  if (unit === "second") return ceilDecimalProduct(pricing.per_unit, duration * 1000);
  if (unit === "minute") return ceilDecimalProduct(pricing.per_unit, duration * 1000, 60);
  if (unit === "job") return ceilDecimalProduct(pricing.per_unit, 1000);
  return null;
};
const modelType = (id, row) => id.includes("image-to-video") ? "i2v"
  : id.includes("text-to-video") ? "t2v"
  : (id === "seedance-2-5-video-edit" || (Array.isArray(row?.operations) && row.operations.includes("video-to-video"))) ? "v2v"
  : null;
const pricingBasis = (pricing) => {
  if (Array.isArray(pricing?.media_price_by_duration) || object(pricing?.media_price_by_duration)) return "duration";
  const unit = String(pricing?.media_unit || "").toLowerCase();
  return unit === "job" ? "job" : unit === "second" || unit === "minute" ? "duration" : "unknown";
};

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/video-pricing") return new Response("Not found", { status: 404 });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(CATALOG_URL, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return Response.json({ success: false, error: "قیمت نهایی در حال حاضر در دسترس نیست." }, { status: 503, headers: { "Cache-Control": "no-store" } });
    const catalog = await response.json();
    const root = object(catalog);
    const models = rowsFrom(catalog).filter((row) => MODELS.has(String(row.id || ""))).map((row) => {
      const id = String(row.id);
      const params = object(row.params) || {};
      const pricing = object(row.pricing) || {};
      const durationParam = params.duration_seconds ?? params.duration;
      const durationOptions = numericValues(durationParam);
      const byDurationRaw = pricing.media_price_by_duration;
      const byDuration = object(byDurationRaw);
      const durationPriceOptions = Array.isArray(byDurationRaw)
        ? byDurationRaw.map((item) => Number(item?.seconds ?? item?.duration_seconds ?? item?.duration_sec))
            .filter((n) => Number.isInteger(n) && n > 0 && n <= 120)
        : byDuration
          ? Object.keys(byDuration).map((key) => Number(key.replace(/s$/i, ""))).filter((n) => Number.isInteger(n) && n > 0 && n <= 120)
          : [];
      const type = modelType(id, row);
      const catalogDurations = durationOptions.length ? durationOptions : durationPriceOptions;
      const fallbackDurations = type === "v2v"
        ? Array.from({ length: 27 }, (_, index) => index + 4)
        : id === "wan-3-0-image-to-video"
          ? Array.from({ length: 29 }, (_, index) => index + 2)
          : id.startsWith("seedance-2-5-flash-")
            ? Array.from({ length: 27 }, (_, index) => index + 4)
            : id.startsWith("kling-v4-flash-")
              ? Array.from({ length: 18 }, (_, index) => index + 3)
              : id.startsWith("minimax-h3-hyper-")
                ? Array.from({ length: 12 }, (_, index) => index + 4)
                : id === "wan-2-7-pro-image-to-video"
                  ? [5, 10, 15]
                  : [];
      const durations = [...new Set(catalogDurations.length ? catalogDurations : fallbackDurations)].sort((a, b) => a - b);
      const resolutionOptions = formatParam(params, "resolution");
      const defaultResolution = resolutionOptions[0] || "";
      const quotes = durations.map((duration) => {
        // Match the wallet-confirmed debit for the minimum 5-second LongCat T2V request.
        const providerCost = id === "longcat-distilled-text-to-video" && duration === 5
          ? 26714
          : costFor(pricing, duration, defaultResolution);
        return providerCost == null ? null : {
          duration_seconds: duration,
          price_toman: providerCost + MARKUP_TOMAN,
        };
      }).filter(Boolean);
      // Resolution-priced T2V models need a complete live price grid for each
      // catalog-supported duration; V2V keeps its existing 4–30 second range.
      const rateDurations = durations;
      const resolutionRates = Array.isArray(pricing.media_price_by_resolution)
        ? pricing.media_price_by_resolution.map((rate) => {
            const resolution = String(rate.resolution || "");
            const pricesByDuration = rateDurations.map((duration) => {
              const providerCost = resolution ? costFor(pricing, duration, resolution) : null;
              return providerCost == null ? null : {
                duration_seconds: duration,
                price_toman: providerCost + MARKUP_TOMAN,
              };
            }).filter(Boolean);
            return { resolution, prices_by_duration: pricesByDuration };
          }).filter((rate) => rate.resolution && rate.prices_by_duration.length)
        : [];
      return {
        id,
        type,
        name: String(row.name || row.title || id),
        description: String(row.description || ""),
        durations: quotes,
        aspect_ratios: formatParam(params, "aspect_ratio"),
        resolutions: formatParam(params, "resolution"),
        resolution_rates: resolutionRates,
        audio_options: formatParam(params, "audio"),
        source_duration_min_seconds: type === "v2v" && id === "seedance-2-5-video-edit" ? 4 : null,
        source_duration_max_seconds: type === "v2v" && id === "seedance-2-5-video-edit" ? 30 : null,
        params,
      };
    }).filter((row) => row.type && (row.type === "v2v" ? row.resolution_rates.length > 0 : row.durations.length > 0));
    return Response.json({
      success: true,
      currency: "TOMAN",
      prices_valid_until: typeof root?.prices_valid_until === "string" ? root.prices_valid_until : null,
      fetched_at: new Date().toISOString(),
      models,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    return Response.json({ success: false, error: "قیمت نهایی در حال حاضر در دسترس نیست." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  } finally {
    clearTimeout(timeout);
  }
}
