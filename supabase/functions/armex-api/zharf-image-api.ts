import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://platform.zharf.ai/v1";
const BUCKET = "lokal-ai-images";
const MARKUP_TOMAN = 5_000;
const MAX_OUTPUT = 20 * 1024 * 1024;
type Row = Record<string, unknown>;
const object = (value: unknown): Row | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
const json = (data: Row, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors,
  } });
const fail = (error: string, status: number, cors: HeadersInit) => json({ success: false, error }, status, cors);
const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const ceilToman = (zharf: number) => Math.ceil(zharf * 1000 - 1e-9);
// Zharf published GPT Image 2 tariffs (ZHARF per image).
// Keep quality-specific provider prices aligned with the catalog values
// established during the tariff review; the same values drive quotes,
// reservations, and the spendability preflight.
// These exact rates are fail-closed against the live Zharf catalog; the 5,000 toman margin is applied after provider cost.
const GPT_PRICES: Record<string, Record<string, number>> = {
  "1K": { low: 5.1056, medium: 17.8696, high: 66.3726 },
  "2K": { low: 7.6584, medium: 33.1863, high: 127.6396 },
  "4K": { low: 12.764, medium: 53.6087, high: 211.8818 },
};

// Fixed user-facing generation tariffs; values are provider ZHARF before the 5,000 toman margin.
const EXTRA_GENERATION_MODELS: Record<string, { name: string; providerZharf: number; quality?: string }> = {
  "recraft-v4-1-flash": { name: "Recraft V4.1 Flash", providerZharf: 1.787 },
  "seedream-5-0-flash": { name: "Seedream 5.0 Flash", providerZharf: 4.5951 },
  "qwen-image-2-1-turbo": { name: "Qwen Image 2.1 Turbo", providerZharf: 5.1056 },
  "gpt-image-2-5-sunburst": { name: "GPT Image 2.5 Sunburst", providerZharf: 7.6584, quality: "low" },
  "grok-imagine-image-2-0": { name: "Grok Imagine Image 2.0", providerZharf: 10.2112, quality: "low" },
};

const FLUX_PRICES: Record<string, number> = {
  "768": 2.0423, "1K": 2.2976, "1.5K": 2.8081, "2K": 3.574, "4K": 9.1901,
};
const ASPECTS = new Set(["1:1","3:2","16:9","21:9","9:16","2:3","3:4","4:5","2:1","7:5","4:3","5:4","5:7"]);
const GPT_ASPECTS = new Set(["1:1","3:2","16:9","21:9","9:16","2:3","3:4","4:5"]);
// Exact size presets exposed by Zharf for gpt-image-2.
// Resolution and quality remain separate, explicit request parameters.
const GPT_SIZE_BY_ASPECT: Record<string, string> = {
  "1:1": "1024x1024",
  "3:2": "1536x1024",
  "16:9": "1536x1024",
  "21:9": "1536x1024",
  "9:16": "1024x1536",
  "2:3": "1024x1536",
  "3:4": "768x1024",
  "4:3": "1024x768",
  "4:5": "768x1024",
};
function quote(model: string, resolution: string, quality: string) {
  let providerZharf: number | undefined;
  if (model === "gpt-image-2") providerZharf = GPT_PRICES[resolution]?.[quality];
  if (model === "flux-3-image-klein") providerZharf = FLUX_PRICES[resolution];
  if (EXTRA_GENERATION_MODELS[model]) providerZharf = EXTRA_GENERATION_MODELS[model].providerZharf;
  if (providerZharf === undefined) return null;
  const providerToman = ceilToman(providerZharf);
  return { providerToman, finalToman: providerToman + MARKUP_TOMAN, providerZharf };
}


async function resolveGenerationModel(apiKey: string, alias: string): Promise<Row> {
  const config = EXTRA_GENERATION_MODELS[alias];
  if (!config) throw new Error("IMAGE_MODEL_NOT_CONFIGURED");
  const response = await fetch(BASE + "/models", {
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("IMAGE_MODEL_CATALOG_HTTP_" + response.status);
  const payload = object(await response.json()) || {};
  const models = Array.isArray(payload.data) ? payload.data.map(object).filter((item): item is Row => item !== null) : [];
  const model = models.find((item) => String(item.name || "") === config.name &&
    String(item.modality || "") === "text->image" && item.available !== false &&
    Array.isArray(item.operations) && item.operations.includes("generate"));
  const pricing = object(model?.pricing) || {};
  const tiers = Array.isArray(pricing.tiers) ? pricing.tiers.map(object).filter((item): item is Row => item !== null) : [];
  const selectedTier = config.quality
    ? tiers.find((item) => String(item.resolution || "") === "1K" &&
        String(item.quality || "") === config.quality && String(item.unit || "") === "image")
    : null;
  const catalogPrice = config.quality ? Number(selectedTier?.zharf) : Number(pricing.per_unit);
  if (!model?.id || String(pricing.media_unit || "") !== "image" ||
      !Number.isFinite(catalogPrice) || Math.abs(catalogPrice - config.providerZharf) > 0.001) {
    throw new Error("IMAGE_MODEL_NOT_AVAILABLE_OR_TARIFF_CHANGED");
  }
  return model;
}

async function resolveLegacyGenerationModel(
  apiKey: string, alias: string, resolution: string, quality: string,
): Promise<Row> {
  const isGpt = alias === "gpt-image-2";
  const expectedId = isGpt ? "gpt-image-2" : alias === "flux-3-image-klein" ? "flux-3-image-klein" : "";
  const expectedName = isGpt ? "GPT Image 2" : alias === "flux-3-image-klein" ? "FLUX 3 Klein" : "";
  const expectedPrice = isGpt ? GPT_PRICES[resolution]?.[quality] : FLUX_PRICES[resolution];
  if (!expectedId || expectedPrice === undefined) throw new Error("IMAGE_MODEL_NOT_CONFIGURED");
  const response = await fetch(BASE + "/models", {
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("IMAGE_MODEL_CATALOG_HTTP_" + response.status);
  const payload = object(await response.json()) || {};
  const models = Array.isArray(payload.data) ? payload.data.map(object).filter((item): item is Row => item !== null) : [];
  const model = models.find((item) => String(item.id || "") === expectedId &&
    String(item.name || "") === expectedName && String(item.modality || "") === "text->image" &&
    item.available !== false && Array.isArray(item.operations) && item.operations.includes("generate"));
  const pricing = object(model?.pricing) || {};
  const tiers = Array.isArray(pricing.tiers) ? pricing.tiers.map(object).filter((item): item is Row => item !== null) : [];
  const tier = tiers.find((item) => String(item.resolution || "") === resolution &&
    String(item.quality || "") === (isGpt ? quality : "") && String(item.unit || "") === "image");
  const livePrice = Number(tier?.zharf);
  if (!model?.id || String(pricing.media_unit || "") !== "image" || !Number.isFinite(livePrice) ||
      Math.abs(livePrice - expectedPrice) > 0.001) throw new Error("IMAGE_MODEL_NOT_AVAILABLE_OR_TARIFF_CHANGED");
  return model;
}

async function getSpendableBalance(apiKey: string) {
  let lastError: unknown = null;
  // This is a read-only balance check. Retry only transport/timeouts; never
  // retry an HTTP response or proceed to generation when spendability is unknown.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(BASE + "/balance", {
        headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(12000),
      });
      const raw = await response.text();
      let parsed: unknown = null;
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
      if (!response.ok) throw new Error("ZHARF_BALANCE_HTTP_" + response.status);
      const data = object(parsed) || {};
      const rawAvailable = data.available ?? data.balance;
      if (rawAvailable === null || rawAvailable === undefined || rawAvailable === "") {
        throw new Error("ZHARF_BALANCE_RESPONSE_INVALID");
      }
      const available = Number(rawAvailable);
      if (!Number.isFinite(available) || available < 0) throw new Error("ZHARF_BALANCE_RESPONSE_INVALID");
      const key = object(data.key) || {};
      return {
        availableZharf: available,
        keySpendLimit: key.spend_limit ?? null,
        keySpent: key.spent ?? null,
      };
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "";
      const retryable = error instanceof TypeError || /timed out|timeout|network|fetch failed/i.test(message);
      if (!retryable || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("ZHARF_BALANCE_CHECK_FAILED");
}
async function sign(db: SupabaseClient, path: string) {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error("IMAGE_SIGN_FAILED");
  return data.signedUrl;
}
function decodeBase64(value: string): Uint8Array {
  const clean = value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const binary = atob(clean);
  if (!binary.length || binary.length > MAX_OUTPUT) throw new Error("IMAGE_OUTPUT_SIZE_INVALID");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function imageType(bytes: Uint8Array) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  throw new Error("IMAGE_OUTPUT_SIGNATURE_INVALID");
}
async function outputBytes(payload: unknown): Promise<Uint8Array> {
  const root = object(payload) || {};
  const data = Array.isArray(root.data) ? object(root.data[0]) : null;
  const first = data || (Array.isArray(root.images) ? object(root.images[0]) : null) || object(root.result);
  const encoded = first?.b64_json ?? first?.image ?? root.b64_json;
  if (typeof encoded === "string" && encoded) return decodeBase64(encoded);
  const rawUrl = first?.url ?? first?.image_url ?? root.url;
  if (typeof rawUrl === "string" && rawUrl) {
    if (rawUrl.startsWith("data:image/")) return decodeBase64(rawUrl);
    const url = new URL(rawUrl, BASE + "/");
    if (url.protocol !== "https:" || url.hostname !== "platform.zharf.ai" || !url.pathname.startsWith("/v1/")) {
      throw new Error("UNTRUSTED_IMAGE_ARTIFACT_URL");
    }
    const response = await fetch(url.toString(), { headers: { Accept: "image/*" }, signal: AbortSignal.timeout(45000) });
    if (!response.ok) throw new Error("IMAGE_ARTIFACT_DOWNLOAD_HTTP_" + response.status);
    if (new URL(response.url).origin !== "https://platform.zharf.ai") throw new Error("UNTRUSTED_IMAGE_ARTIFACT_REDIRECT");
    const mime = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
    if (!["image/png","image/jpeg","image/webp"].includes(mime)) throw new Error("IMAGE_ARTIFACT_MIME_INVALID");
    const length = Number(response.headers.get("content-length") || 0);
    if (length > MAX_OUTPUT) throw new Error("IMAGE_OUTPUT_SIZE_INVALID");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_OUTPUT) throw new Error("IMAGE_OUTPUT_SIZE_INVALID");
    return bytes;
  }
  throw new Error("IMAGE_OUTPUT_MISSING");
}
async function mark(db: SupabaseClient, id: string, status: "submitting" | "submission_unknown", code: string | null) {
  const { data, error } = await db.rpc("armex_mark_zharf_image_submission", {
    p_job_id: id, p_status: status, p_error_code: code,
  });
  if (error || data !== true) throw new Error("IMAGE_STATE_UPDATE_FAILED");
}
async function failJob(db: SupabaseClient, id: string, code: string) {
  const { data, error } = await db.rpc("armex_fail_zharf_image_job", { p_job_id: id, p_error_code: code.slice(0,80) });
  if (error || data !== true) throw new Error("IMAGE_REFUND_NOT_CONFIRMED");
}
async function completedJob(db: SupabaseClient, job: Row, cors: HeadersInit) {
  const url = job.storage_path ? await sign(db, String(job.storage_path)) : null;
  return json({ success: true, duplicate: true, job: {
    id: job.id, status: job.status, model: job.model, prompt: job.prompt,
    resolution: object(job.parameters)?.resolution, aspect_ratio: object(job.parameters)?.aspect_ratio,
    credits_charged: job.reserved_toman, image_url: url, error_code: job.error_code,
  } }, 200, cors);
}
async function status(db: SupabaseClient, userId: string, jobId: string, cors: HeadersInit) {
  if (!isUuid(jobId)) return fail("شناسهٔ درخواست معتبر نیست.",400,cors);
  const { data: job, error } = await db.from("armex_zharf_image_jobs").select("*").eq("id",jobId).eq("user_id",userId).maybeSingle();
  if (error || !job) return fail("درخواست تصویر پیدا نشد.",404,cors);
  if (job.status === "completed") return await completedJob(db,job,cors);
  if (job.status === "submitting" && Date.now() - Date.parse(String(job.created_at || "")) > 180000) {
    await mark(db, String(job.id), "submission_unknown", "stale_submission_no_provider_job_id").catch(() => null);
    job.status = "submission_unknown";
    job.error_code = "stale_submission_no_provider_job_id";
  }
  return json({ success:true, job:{ id:job.id,status:job.status,model:job.model,
    credits_charged:job.reserved_toman,error_code:job.error_code } },200,cors);
}
async function history(db: SupabaseClient, userId: string, cors: HeadersInit) {
  const { data, error } = await db.from("armex_zharf_image_jobs")
    .select("id,model,prompt,parameters,reserved_toman,storage_path,created_at")
    .eq("user_id",userId).eq("status","completed").not("storage_path","is",null)
    .order("created_at",{ascending:false}).limit(100);
  if (error) return fail("دریافت گالری تصاویر ژرف ناموفق بود.",500,cors);
  const images = await Promise.all((data || []).map(async (item: Row) => {
    try {
      const params = object(item.parameters) || {};
      return { id:item.id,model:item.model,prompt:item.prompt,resolution:params.resolution,
        aspect_ratio:params.aspect_ratio,credits_charged:item.reserved_toman,
        created_at:item.created_at,image_url:await sign(db,String(item.storage_path)) };
    } catch { return null; }
  }));
  return json({success:true,images:images.filter(Boolean)},200,cors);
}
export async function handleZharfImageApi(
  db: SupabaseClient,userId: string,action: string,body: Row|null,jobId: string,cors: HeadersInit,
): Promise<Response> {
  if (action === "zharf_image_history") return await history(db,userId,cors);
  if (action === "zharf_image_status") return await status(db,userId,jobId,cors);
  if (action === "zharf_image_catalog") {
    try {
      // Zharf's public model catalog is the source of truth for live model IDs,
      // supported operations, options, and provider pricing. Never expose the API key.
      const response = await fetch(BASE + "/models", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return fail("دریافت فهرست زنده مدل‌های تصویر ممکن نشد.",503,cors);
      const payload = object(await response.json()) || {};
      const models = Array.isArray(payload.data) ? payload.data.map(object).filter((item): item is Row => item !== null) : [];
      const requested = new Set([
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
      ]);
      const catalog = models.filter((item) => requested.has(String(item.name || "")))
        .map((item) => ({
          id: String(item.id || ""),
          name: String(item.name || ""),
          operations: Array.isArray(item.operations) ? item.operations.filter((value) => typeof value === "string") : [],
          modality: typeof item.modality === "string" ? item.modality : null,
          available: item.available !== false,
          pricing: object(item.pricing) || {},
          params: object(item.params) || {},
        })).filter((item) => item.id && item.operations.length);
      return json({success:true,catalog,prices_valid_until:payload.prices_valid_until || null},200,cors);
    } catch (error) {
      console.error("Zharf image catalog lookup failed", {
        code: error instanceof Error ? error.message.slice(0,80) : "catalog_lookup_failed",
      });
      return fail("فهرست زنده مدل‌ها موقتاً در دسترس نیست؛ قیمت یا شناسه‌ای حدس زده نشد.",503,cors);
    }
  }
  const model = String(body?.model || "");
  const resolution = String(body?.resolution || "");
  const quality = String(body?.quality || "medium");
  const aspect = String(body?.aspect_ratio || "1:1");
  const price = quote(model,resolution,quality);
  if (action === "zharf_image_quote") {
    if (!price || !ASPECTS.has(aspect) || (model === "gpt-image-2" && !GPT_ASPECTS.has(aspect))) return fail("مدل یا تنظیمات تصویر معتبر نیست.",400,cors);
    const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
    if (!apiKey) return fail("کلید امن ژرف در سرور تنظیم نشده است.",503,cors);
    try {
      if (model === "gpt-image-2" || model === "flux-3-image-klein") await resolveLegacyGenerationModel(apiKey, model, resolution, quality);
      else if (EXTRA_GENERATION_MODELS[model]) await resolveGenerationModel(apiKey, model);
      else return fail("این مدل تولید تصویر در اتصال ژرف پیکربندی نشده است.",503,cors);
    } catch (error) {
      console.error("Zharf image quote validation failed", { model, resolution, quality,
        code: error instanceof Error ? error.message.slice(0,80) : "quote_validation_failed" });
      return fail("شناسه یا تعرفهٔ زندهٔ این مدل با تنظیمات برنامه مطابقت ندارد؛ برای جلوگیری از کسر مبلغ اشتباه، درخواست متوقف شد.",503,cors);
    }
    return json({success:true,model,resolution,quality: model === "gpt-image-2" ? quality : null,
      price_toman:price.finalToman,currency:"TOMAN"},200,cors);
  }
  if (action !== "create_zharf_image") return fail("عملیات تصویر ژرف معتبر نیست.",400,cors);
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!isUuid(body?.request_id) || !prompt || prompt.length > 2048 || !price || !ASPECTS.has(aspect) || (model === "gpt-image-2" && !GPT_ASPECTS.has(aspect))) {
    return fail("متن یا تنظیمات درخواست تصویر معتبر نیست.",400,cors);
  }
  if (model === "gpt-image-2" && !["low","medium","high"].includes(quality)) return fail("کیفیت انتخاب‌شده معتبر نیست.",400,cors);
  const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
  if (!apiKey) return fail("کلید امن ژرف در سرور تنظیم نشده است.",503,cors);
  const extraModel = EXTRA_GENERATION_MODELS[model] ? await resolveGenerationModel(apiKey, model).catch((error) => {
    console.error("Zharf image model lookup failed", { model, code: error instanceof Error ? error.message.slice(0, 80) : "lookup_failed" });
    return null;
  }) : null;
  if (EXTRA_GENERATION_MODELS[model] && !extraModel) {
    return fail("این مدل در فهرست فعال سرویس‌دهنده پیدا نشد؛ هیچ اعتباری رزرو یا کسر نشد.", 503, cors);
  }
  const legacyModel = model === "gpt-image-2" || model === "flux-3-image-klein"
    ? await resolveLegacyGenerationModel(apiKey, model, resolution, quality).catch((error) => {
      console.error("Zharf legacy image model lookup failed", { model, resolution, quality,
        code: error instanceof Error ? error.message.slice(0,80) : "lookup_failed" }); return null;
    }) : null;
  if ((model === "gpt-image-2" || model === "flux-3-image-klein") && !legacyModel)
    return fail("شناسه یا تعرفهٔ زندهٔ این مدل با تنظیمات برنامه مطابقت ندارد؛ هیچ اعتباری رزرو یا کسر نشد.",503,cors);
  const gptSize = model === "gpt-image-2" ? GPT_SIZE_BY_ASPECT[aspect] : undefined;
  if (model === "gpt-image-2" && !gptSize) return fail("اندازهٔ تصویر برای نسبت انتخاب‌شده معتبر نیست.",400,cors);
  // Keep the existing GPT Image 2 and FLUX 3 Klein controls unchanged.
  // New fixed-price models use provider defaults unless their own selector is added later.
  const usesLegacyImageOptions = model === "gpt-image-2" || model === "flux-3-image-klein";
  const params = usesLegacyImageOptions
    ? { resolution, aspect_ratio: aspect, ...(model === "gpt-image-2" ? { quality, size:gptSize } : {}) }
    : {};
  const { data: reserved, error: reserveError } = await db.rpc("armex_reserve_zharf_image_job", {
    p_user_id:userId,p_request_id:body.request_id,p_model:model,p_prompt:prompt,
    p_parameters:params,p_reserved_toman:price.finalToman,
  });
  if (reserveError || !reserved?.success) {
    if (reserved?.code === "insufficient_credits") return fail("موجودی اعتبار تولید تصویر کافی نیست.",402,cors);
    if (reserved?.code === "request_id_conflict") return fail("شناسهٔ درخواست قبلاً با اطلاعات متفاوت استفاده شده است.",409,cors);
    return fail("رزرو امن اعتبار تصویر انجام نشد.",409,cors);
  }
  const id = String(reserved.job_id || "");
  if (!isUuid(id)) return fail("شناسهٔ رزرو تصویر معتبر نیست.",500,cors);
  if (reserved.duplicate) {
    const { data: prior } = await db.from("armex_zharf_image_jobs").select("*").eq("id",id).eq("user_id",userId).maybeSingle();
    if (!prior) return fail("بازیابی درخواست تصویر ناموفق بود.",503,cors);
    if (prior.status === "completed") return await completedJob(db,prior,cors);
    if (prior.status === "failed") return json({success:true,duplicate:true,refunded:true,job:{id,status:"failed",error_code:prior.error_code || "previous_attempt_failed"},message:"درخواست قبلی ناموفق بوده و بازگشت اعتبار آن تأیید شده است؛ می‌توان درخواست تازه‌ای ثبت کرد."},200,cors);
    return json({success:true,duplicate:true,job:{id,status:prior.status,model,credits_charged:prior.reserved_toman},
      message:"درخواست قبلی هنوز تعیین‌تکلیف نشده است؛ برای جلوگیری از تولید یا کسر اعتبار تکراری، دوباره ارسال نشد."},202,cors);
  }
  let spendability: Awaited<ReturnType<typeof getSpendableBalance>>;
  try {
    spendability = await getSpendableBalance(apiKey);
  } catch (error) {
    console.error("Zharf image spendability preflight failed", {
      jobId:id, model, resolution, quality,
      code: error instanceof Error ? error.message.slice(0, 80) : "balance_check_failed",
    });
    try {
      await failJob(db,id,"provider_balance_preflight_failed");
    } catch {
      return fail("وضعیت اعتبار ژرف بررسی نشد و بازگشت اعتبار رزروشده در LOKAL AI تأیید نشد؛ درخواست جدیدی ارسال نکن و وضعیت کیف پول را بررسی کن.",500,cors);
    }
    return fail("وضعیت اعتبار قابل‌مصرف کلید API ژرف بررسی نشد؛ اعتبار رزروشده در LOKAL AI برگشت داده شد و درخواست به ژرف ارسال نشد.",503,cors);
  }
  console.info("Zharf image spendability preflight", {
    jobId:id, model, resolution, quality,
    requiredProviderZharf: price.providerZharf,
    availableZharf: spendability.availableZharf,
    keySpendLimit: spendability.keySpendLimit,
    keySpent: spendability.keySpent,
  });
  if (spendability.availableZharf + 1e-9 < price.providerZharf) {
    try {
      await failJob(db,id,"provider_insufficient_balance_preflight");
    } catch {
      return fail("اعتبار قابل‌مصرف کلید ژرف کافی نیست و بازگشت اعتبار رزروشده در LOKAL AI تأیید نشد؛ درخواست جدیدی ارسال نکن و وضعیت کیف پول را بررسی کن.",500,cors);
    }
    return fail("اعتبار قابل‌مصرف این کلید API ژرف برای هزینهٔ مدل کافی نیست؛ موجودی کیف پول و محدودیت هزینهٔ خود کلید را در ژرف بررسی کن. اعتبار رزروشده در LOKAL AI برگشت داده شد و درخواست به ژرف ارسال نشد.",402,cors);
  }
  try {
    await mark(db,id,"submitting",null);
  } catch {
    await failJob(db,id,"submission_start_failed").catch(()=>null);
    return fail("شروع درخواست تأیید نشد؛ وضعیت اعتبار را بررسی کن و درخواست تازه‌ای نساز.",503,cors);
  }
  const processJob = async (): Promise<Response> => {
    try {
    const payload: Row = {
      model: extraModel ? String(extraModel.id) : legacyModel ? String(legacyModel.id) : model,
      prompt, n:1,
    };
    if (usesLegacyImageOptions) {
      payload.resolution = resolution;
      payload.aspect_ratio = aspect;
    }
    if (extraModel && EXTRA_GENERATION_MODELS[model]?.quality) {
      payload.quality = EXTRA_GENERATION_MODELS[model].quality;
    }
    if (model === "gpt-image-2") {
      payload.quality = quality;
      payload.size = gptSize;
    }
    const response = await fetch(BASE + "/images/generations", {
      method:"POST",headers:{Authorization:"Bearer "+apiKey,Accept:"application/json",
        "Content-Type":"application/json","Idempotency-Key":id},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(130000),
    });
    const raw = await response.text();
    let result: unknown = null;
    try { result = JSON.parse(raw); } catch { result = null; }
    if (!response.ok) {
      const root = object(result), err = object(root?.error) || root || {};
      const code = typeof err.code === "string" ? err.code.replace(/[^A-Za-z0-9_.-]/g,"").slice(0,60) : "";
      const providerRequestId = response.headers.get("x-zharf-request-id");
      const providerMessage = typeof err.message === "string" ? err.message.replace(/[\\r\\n]+/g," ").slice(0,180) : "";
      console.error("Zharf image provider rejected request", {
        jobId:id, model, resolution, quality, aspectRatio:aspect,
        requiredProviderZharf:price.providerZharf,
        status:response.status, providerCode:code || null,
        providerMessage:providerMessage || null,
        providerRequestId,
        providerCostHeader:response.headers.get("x-zharf-cost"),
        availableZharfAtPreflight:spendability.availableZharf,
      });
      const definitive = response.status >= 400 && response.status < 500 && ![408,409,429].includes(response.status);
      if (definitive) {
        await failJob(db,id,"provider_rejected_"+response.status+"_"+(code || "request"));
        if (response.status === 402) return json({success:false,error_code:"provider_payment_required",
          provider_code:code || null,provider_request_id:providerRequestId,
          error:code === "key_spend_limit"
            ? "محدودیت هزینهٔ این کلید API ژرف مانع درخواست شد. سقف مصرف و مقدار باقی‌ماندهٔ کلید را در ژرف بررسی کن؛ اعتبار رزروشده در LOKAL AI برگشت داده شد."
            : "ژرف درخواست را به‌دلیل کافی نبودن اعتبار قابل‌مصرف کلید API رد کرد. موجودی قابل‌مصرف کلید را در ژرف بررسی کن؛ اعتبار رزروشده در LOKAL AI برگشت داده شد."},502,cors);
        return json({success:false,error_code:"provider_rejected",
          error:"سامانه ژرف درخواست تصویر را نپذیرفت (HTTP "+response.status+"). اعتبار رزروشده برگشت داده شد."},502,cors);
      }
      await mark(db,id,"submission_unknown","provider_http_"+response.status);
      return json({success:false,error_code:"provider_submission_unknown",job:{id,status:"submission_unknown"},
        error:"پاسخ قطعی از ژرف دریافت نشد؛ اعتبار رزروشده حفظ شده و درخواست را دوباره ارسال نکن."},202,cors);
    }
    if (!result) {
      await mark(db,id,"submission_unknown","provider_response_invalid");
      return json({success:false,error_code:"provider_response_invalid",job:{id,status:"submission_unknown"},
        error:"پاسخ ژرف قابل تأیید نیست؛ اعتبار رزروشده حفظ شده است."},202,cors);
    }
    let bytes: Uint8Array;
    try { bytes = await outputBytes(result); }
    catch {
      await mark(db,id,"submission_unknown","provider_output_unverified");
      return json({success:false,error_code:"provider_output_unverified",job:{id,status:"submission_unknown"},
        error:"ژرف پاسخ موفق داد اما فایل تصویر قابل ذخیره‌سازی نبود؛ اعتبار رزروشده حفظ شده است."},202,cors);
    }
    const type = imageType(bytes);
    const path = userId + "/zharf/" + id + "." + type.ext;
    const { error: uploadError } = await db.storage.from(BUCKET).upload(path,bytes,{
      contentType:type.mime,upsert:false,cacheControl:"3600",
    });
    if (uploadError) {
      await mark(db,id,"submission_unknown","private_storage_failed");
      return json({success:false,error_code:"private_storage_failed",job:{id,status:"submission_unknown"},
        error:"تصویر ساخته شد اما ذخیره‌سازی خصوصی کامل نشد؛ اعتبار رزروشده حفظ شده است."},202,cors);
    }
    const usage = object(object(result)?.usage);
    const rawCost = usage?.cost_zharf ?? object(result)?.cost_zharf;
    const providerCost = rawCost === undefined || rawCost === null || rawCost === "" ? null : Number(rawCost);
    const { data: completed, error: completeError } = await db.rpc("armex_complete_zharf_image_job",{
      p_job_id:id,p_storage_path:path,p_mime_type:type.mime,
      p_provider_cost_zharf:Number.isFinite(providerCost) ? providerCost : null,
    });
    if (completeError || completed !== true) {
      await db.storage.from(BUCKET).remove([path]);
      await mark(db,id,"submission_unknown","completion_not_confirmed");
      return json({success:false,error_code:"completion_not_confirmed",job:{id,status:"submission_unknown"},
        error:"فایل ساخته شد اما ثبت نهایی آن تأیید نشد؛ اعتبار رزروشده حفظ شده است."},202,cors);
    }
    const { data: job } = await db.from("armex_zharf_image_jobs").select("*").eq("id",id).maybeSingle();
    return await completedJob(db,job || {id,status:"completed",model,prompt,parameters:params,reserved_toman:price.finalToman,storage_path:path},cors);
    } catch (error) {
      await mark(db,id,"submission_unknown",error instanceof Error ? error.name : "transport_unknown").catch(()=>null);
      return json({success:false,error_code:"submission_transport_unknown",job:{id,status:"submission_unknown"},
        error:"نتیجهٔ ارسال به ژرف نامشخص است؛ اعتبار رزروشده حفظ شده و برای جلوگیری از هزینهٔ تکراری درخواست را دوباره نفرست."},202,cors);
    }
  };
  const task = processJob();
  const runtime = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } }).EdgeRuntime;
  if (typeof runtime?.waitUntil === "function") {
    runtime.waitUntil(task);
    console.info("Zharf image background task dispatched", { jobId: id, model, resolution, quality });
    return json({success:true,job:{id,status:"submitting",model,credits_charged:price.finalToman},
      message:"درخواست ثبت شد؛ پردازش در پس‌زمینه ادامه دارد."},202,cors);
  }
  return await task;
}
