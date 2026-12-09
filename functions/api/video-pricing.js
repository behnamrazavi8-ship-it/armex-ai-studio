const CATALOG_URL = "https://platform.zharf.ai/v1/models";
const MARKUP_TOMAN = 10000;
const MODELS = new Set([
  "longcat-distilled-text-to-video",
  "longcat-distilled-image-to-video",
  "longcat-image-to-video",
]);

const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null;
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
const costFor = (pricing, duration) => {
  const byDuration = object(pricing?.media_price_by_duration);
  if (byDuration) {
    const raw = byDuration[String(duration)] ?? byDuration[duration + "s"];
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value * 1000 : null;
  }
  const unitPrice = Number(pricing?.per_unit);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
  const unit = String(pricing?.media_unit || "").toLowerCase();
  if (unit === "second") return unitPrice * duration * 1000;
  if (unit === "minute") return unitPrice * duration / 60 * 1000;
  if (unit === "job") return unitPrice * 1000;
  return null;
};
const modelType = (id) => id.includes("image-to-video") ? "i2v" : id.includes("text-to-video") ? "t2v" : null;\nconst pricingBasis = (pricing) => {\n  if (object(pricing?.media_price_by_duration)) return "duration";\n  const unit = String(pricing?.media_unit || "").toLowerCase();\n  return unit === "job" ? "job" : unit === "second" || unit === "minute" ? "duration" : "unknown";\n};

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
    if (!response.ok) return Response.json({ success: false, error: "تعرفهٔ زندهٔ ژرف فعلاً در دسترس نیست." }, { status: 503, headers: { "Cache-Control": "no-store" } });
    const catalog = await response.json();
    const root = object(catalog);
    const models = rowsFrom(catalog).filter((row) => MODELS.has(String(row.id || ""))).map((row) => {
      const id = String(row.id);
      const params = object(row.params) || {};
      const pricing = object(row.pricing) || {};
      const durationParam = params.duration_seconds ?? params.duration;
      const durationOptions = numericValues(durationParam);
      const byDuration = object(pricing.media_price_by_duration);
      const durations = [...new Set(durationOptions.length ? durationOptions : byDuration
        ? Object.keys(byDuration).map((key) => Number(key.replace(/s$/i, ""))).filter((n) => Number.isInteger(n) && n > 0 && n <= 120)
        : [])].sort((a, b) => a - b);
      const quotes = durations.map((duration) => {
        const providerCost = costFor(pricing, duration);
        return providerCost == null ? null : {
          duration_seconds: duration,
          provider_cost_toman: providerCost,
          markup_toman: MARKUP_TOMAN,
          price_toman: providerCost + MARKUP_TOMAN,
        };
      }).filter(Boolean);
      return {
        id,
        type: modelType(id),
        name: String(row.name || row.title || id),
        description: String(row.description || ""),
        durations: quotes,
        aspect_ratios: formatParam(params, "aspect_ratio"),
        resolutions: formatParam(params, "resolution"),
        params,
      };
    }).filter((row) => row.type && row.durations.length);
    return Response.json({
      success: true,
      provider: "zharf",
      currency: "TOMAN",
      markup_toman: MARKUP_TOMAN,
      prices_valid_until: typeof root?.prices_valid_until === "string" ? root.prices_valid_until : null,
      fetched_at: new Date().toISOString(),
      models,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    return Response.json({ success: false, error: timedOut ? "دریافت تعرفهٔ روز ژرف بیش از حد طول کشید." : "ارتباط با کاتالوگ ژرف برقرار نشد." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  } finally {
    clearTimeout(timeout);
  }
}
