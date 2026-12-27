const CATALOG_URL = "https://platform.zharf.ai/v1/models?include_unavailable=true";
const NO_STORE = { "Cache-Control": "no-store" };
const EDIT_MODELS = [
  { model: "muse-image-edit", name: "Muse Image (image-to-image)" },
  { model: "seedream-v5-5-edit", name: "Seedream V5.5 (image-to-image)" },
  { model: "grok-imagine-edit", name: "Grok Imagine — Edit" },
  { model: "gpt-image-2-5-sunburst-edit", name: "GPT Image 2.5 Sunburst (image-to-image)", quality: "low" },
  { model: "minimax-h3-image-edit", name: "MiniMax H3 Image (image-to-image)" },
];
const json = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });
const ceilToman = (zharf) => Math.ceil(zharf * 1000 - 1e-9);

function quoteModel(rows, spec) {
  const row = rows.find((item) =>
    String(item?.name || "") === spec.name &&
    String(item?.modality || "") === "text->image" &&
    item?.available === true &&
    Array.isArray(item?.operations) && item.operations.includes("edit") &&
    Array.isArray(item?.supported_parameters) && item.supported_parameters.includes("response_format")
  );
  if (!row?.id) return { model: spec.model, name: spec.name, available: false, price_toman: null, input_count: 1 };

  const pricing = row.pricing && typeof row.pricing === "object" && !Array.isArray(row.pricing) ? row.pricing : {};
  const tiers = Array.isArray(pricing.tiers) ? pricing.tiers : [];
  const selectedTier = spec.quality
    ? tiers.find((tier) => String(tier?.resolution || "") === "1K" &&
        String(tier?.quality || "") === spec.quality && String(tier?.unit || "") === "image")
    : null;
  const providerZharf = spec.quality ? Number(selectedTier?.zharf) : Number(pricing.per_unit);
  const inputImageZharf = Number(pricing.input_image ?? 0);
  const inputImagesIncluded = Number(pricing.input_images_included ?? 0);
  if (String(pricing.media_unit || "") !== "image" ||
      !Number.isFinite(providerZharf) || providerZharf <= 0 ||
      !Number.isFinite(inputImageZharf) || inputImageZharf < 0 ||
      !Number.isInteger(inputImagesIncluded) || inputImagesIncluded < 0) {
    return { model: spec.model, name: spec.name, available: false, price_toman: null, input_count: 1 };
  }
  const providerCost = providerZharf + Math.max(0, 1 - inputImagesIncluded) * inputImageZharf;
  const price = ceilToman(providerCost) + 5000;
  if (!Number.isSafeInteger(price) || price <= 0) {
    return { model: spec.model, name: spec.name, available: false, price_toman: null, input_count: 1 };
  }
  return { model: spec.model, name: spec.name, available: true, price_toman: price, input_count: 1 };
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/image-pricing") return new Response("Not found", { status: 404 });
  try {
    const response = await fetch(CATALOG_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return json({
      success: false,
      error: "تعرفهٔ زندهٔ ویرایش تصویر فعلاً قابل تأیید نیست؛ قیمت قدیمی نمایش داده نمی‌شود.",
    }, 503);
    const catalog = await response.json();
    const validUntil = Date.parse(String(catalog?.prices_valid_until || ""));
    if (!Array.isArray(catalog?.data) || !Number.isFinite(validUntil) || validUntil <= Date.now()) {
      return json({
        success: false,
        error: "اعتبار زمانی کاتالوگ قیمت ویرایش تصویر قابل تأیید نیست؛ قیمت قدیمی نمایش داده نمی‌شود.",
      }, 503);
    }
    const prices = EDIT_MODELS.map((spec) => quoteModel(catalog.data, spec));
    return json({
      success: true,
      prices,
      prices_valid_until: new Date(validUntil).toISOString(),
    });
  } catch {
    return json({
      success: false,
      error: "دریافت تعرفهٔ زندهٔ ویرایش تصویر ناموفق بود؛ قیمت قدیمی نمایش داده نمی‌شود.",
    }, 503);
  }
}
