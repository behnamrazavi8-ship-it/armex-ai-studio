import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const BASE_URL = "https://platform.zharf.ai/v1";
const MODEL = "longcat-distilled-text-to-video";
const MAX_PROMPT_CHARS = 1800;
const json = (data: Record<string, unknown>, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors } });
const fail = (error: string, status: number, cors: HeadersInit) => json({ success: false, error }, status, cors);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function providerJob(payload: unknown) {
  const root = record(payload);
  const data = record(root?.data) ?? root;
  if (!data) return null;
  const output = record(data.output) ?? record(data.result);
  const id = typeof data.id === "string" ? data.id : typeof data.job_id === "string" ? data.job_id : "";
  const status = typeof data.status === "string" ? data.status.toLowerCase() : "unknown";
  const outputUrl = [data.video_url, data.output_url, data.url, output?.video_url, output?.url]
    .find((value) => typeof value === "string" && /^https:\/\//i.test(value as string));
  return {
    id,
    status,
    output_url: typeof outputUrl === "string" ? outputUrl : null,
    model: typeof data.model === "string" ? data.model : MODEL,
  };
}

async function isZharfVideoAdmin(db: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await db.auth.admin.getUserById(userId);
    return !error && data.user?.app_metadata?.lokal_payment_admin === true;
  } catch { return false; }
}


const ZHARF_MARKUP_TOMAN = 10_000;
const QUOTABLE_ZHARF_MODELS = new Set([
  "longcat-distilled-text-to-video",
  "longcat-distilled-image-to-video",
  "longcat-image-to-video",
]);

function modelCatalogRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.map(record).filter((row): row is Record<string, unknown> => !!row);
  const root = record(payload);
  const rows = Array.isArray(root?.data) ? root.data : Array.isArray(root?.models) ? root.models : [];
  return rows.map(record).filter((row): row is Record<string, unknown> => !!row);
}

function priceForDuration(pricing: Record<string, unknown>, duration: number): number | null {
  const byDuration = record(pricing.media_price_by_duration);
  if (byDuration) {
    const exact = byDuration[String(duration)] ?? byDuration[`${duration}s`];
    const value = typeof exact === "number" ? exact : typeof exact === "string" ? Number(exact) : NaN;
    return Number.isFinite(value) && value >= 0 ? value * 1000 : null;
  }
  const unitPrice = typeof pricing.per_unit === "number"
    ? pricing.per_unit
    : typeof pricing.per_unit === "string" ? Number(pricing.per_unit) : NaN;
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
  const unit = String(pricing.media_unit || "").toLowerCase();
  if (unit === "second") return unitPrice * duration * 1000;
  if (unit === "job") return unitPrice * 1000;
  if (unit === "minute") return unitPrice * (duration / 60) * 1000;
  return null;
}

async function quoteZharfVideo(body: Record<string, unknown>, cors: HeadersInit): Promise<Response> {
  const model = typeof body.model === "string" ? body.model : "longcat-distilled-text-to-video";
  const duration = Number(body.duration_seconds ?? 5);
  if (!QUOTABLE_ZHARF_MODELS.has(model)) {
    return fail("مدل انتخاب‌شده در فهرست مدل‌های قیمت‌گذاری‌شده ژرف نیست.", 400, cors);
  }
  if (!Number.isInteger(duration) || duration < 1 || duration > 120) {
    return fail("مدت انتخاب‌شده معتبر نیست.", 400, cors);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(BASE_URL + "/models", {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error("Zharf model catalog unavailable", { status: response.status });
      return fail("دریافت تعرفه روز ژرف ممکن نشد؛ فعلاً قیمت قابل اعلام نیست.", 503, cors);
    }
    const catalog = await response.json().catch(() => null);
    const modelRow = modelCatalogRows(catalog).find((row) => row.id === model);
    if (!modelRow) return fail("این مدل اکنون در فهرست قابل‌استفاده ژرف نیست.", 404, cors);
    const pricing = record(modelRow.pricing);
    if (!pricing) return fail("تعرفه معتبر برای این مدل از ژرف دریافت نشد.", 503, cors);
    const providerCost = priceForDuration(pricing, duration);
    if (providerCost == null || !Number.isSafeInteger(Math.round(providerCost))) {
      return fail("تعرفه این مدت در فهرست رسمی ژرف مشخص نیست؛ قیمت حدسی اعلام نمی‌شود.", 503, cors);
    }
    const params = record(modelRow.params);
    const root = record(catalog);
    return json({
      success: true,
      provider: "zharf",
      model,
      duration_seconds: duration,
      provider_cost_toman: providerCost,
      markup_toman: ZHARF_MARKUP_TOMAN,
      price_toman: providerCost + ZHARF_MARKUP_TOMAN,
      currency: "TOMAN",
      prices_valid_until: typeof root?.prices_valid_until === "string" ? root.prices_valid_until : null,
      model_params: params,
      pricing_source: "live_zharf_model_catalog",
    }, 200, cors);
  } catch (error) {
    console.error("Zharf quote lookup failed", { code: error instanceof Error && error.name === "AbortError" ? "timeout" : "network_error" });
    return fail("ارتباط با فهرست تعرفه روز ژرف برقرار نشد؛ فعلاً قیمت قابل اعلام نیست.", 503, cors);
  } finally {
    clearTimeout(timeout);
  }
}

export async function handleZharfVideoApi(
  db: SupabaseClient,
  userId: string,
  action: string,
  body: Record<string, unknown> | null,
  jobId: string,
  cors: HeadersInit,
): Promise<Response> {
  if (action === "zharf_video_quote") {
    return body ? await quoteZharfVideo(body, cors) : fail("مشخصات قیمت معتبر نیست.", 400, cors);
  }
  if (Deno.env.get("ZHARF_VIDEO_ENABLED")?.trim().toLowerCase() !== "true") {
    return fail("ساخت ویدئو با ژرف هنوز فعال نشده است؛ هیچ هزینه‌ای ایجاد نشد.", 503, cors);
  }
  if (!await isZharfVideoAdmin(db, userId)) return fail("این اتصال تا زمان تکمیل سیستم اعتبار LOKAL فقط برای مدیر مجاز است.", 403, cors);
  const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
  if (!apiKey) return fail("کلید امن ژرف هنوز در سرور تنظیم نشده است.", 503, cors);
  if (action === "create_zharf_video") {
    if (!body) return fail("درخواست ساخت ویدئو معتبر نیست.", 400, cors);
    const model = typeof body.model === "string" ? body.model : MODEL;
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const duration = Number(body.duration_seconds ?? 5);
    const aspectRatio = typeof body.aspect_ratio === "string" ? body.aspect_ratio : "16:9";
    const resolution = typeof body.resolution === "string" ? body.resolution : "720p";
    const imageUrl = typeof body.image_url === "string" ? body.image_url.trim() : "";
    const isImageToVideo = model.endsWith("image-to-video");
    if (!QUOTABLE_ZHARF_MODELS.has(model)) return fail("مدل انتخاب‌شده برای استودیوهای ژرف مجاز نیست.", 400, cors);
    if (!prompt || prompt.length > MAX_PROMPT_CHARS) return fail("توضیح ویدئو باید بین ۱ تا ۱۸۰۰ نویسه باشد.", 400, cors);
    if (![5, 10, 15, 20, 30].includes(duration)) return fail("مدت انتخاب‌شده پشتیبانی نمی‌شود.", 400, cors);
    if (!["16:9", "9:16", "1:1"].includes(aspectRatio) || resolution !== "720p") {
      return fail("نسبت تصویر یا وضوح انتخاب‌شده پشتیبانی نمی‌شود.", 400, cors);
    }
    if (isImageToVideo && !/^https:\/\//i.test(imageUrl)) return fail("برای I2V باید پیوند امن تصویر ورودی ارسال شود.", 400, cors);
    if (!isImageToVideo && imageUrl) return fail("مدل T2V ورودی تصویر نمی‌پذیرد.", 400, cors);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(BASE_URL + "/video/generations", {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ model, prompt, duration_seconds: duration, aspect_ratio: aspectRatio, resolution, ...(isImageToVideo ? { image_url: imageUrl } : {}) }),
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        console.error("Zharf video submission failed", { status: response.status });
        return fail("ژرف درخواست ساخت ویدئو را نپذیرفت. وضعیت و اعتبار حساب را بررسی کنید.", response.status === 429 ? 429 : 502, cors);
      }
      const job = providerJob(payload);
      if (!job?.id) {
        console.error("Zharf video submission response missing job id");
        return fail("پاسخ ژرف شناسهٔ درخواست نداشت؛ برای جلوگیری از هزینهٔ تکراری، درخواست دوباره ارسال نکنید.", 502, cors);
      }
      return json({ success: true, provider: "zharf", job, message: "درخواست ساخت در ژرف ثبت شد." }, 202, cors);
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "AbortError";
      console.error("Zharf video submission transport failed", { code: timedOut ? "timeout" : "network_error" });
      return fail("پاسخ ثبت درخواست از ژرف دریافت نشد؛ پیش از ارسال دوباره، شناسه و وضعیت درخواست را بررسی کنید.", timedOut ? 504 : 502, cors);
    } finally { clearTimeout(timeout); }
  }
  if (action === "zharf_video_status") {
    if (!jobId || !/^[A-Za-z0-9._:-]{1,160}$/.test(jobId)) return fail("شناسه درخواست ژرف معتبر نیست.", 400, cors);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(BASE_URL + "/video/generations/" + encodeURIComponent(jobId), {
        method: "GET",
        headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        console.error("Zharf video status lookup failed", { status: response.status });
        return fail("وضعیت درخواست از ژرف دریافت نشد.", response.status === 404 ? 404 : 502, cors);
      }
      const job = providerJob(payload);
      if (!job) return fail("پاسخ وضعیت ژرف قابل‌تشخیص نیست.", 502, cors);
      return json({ success: true, provider: "zharf", job }, 200, cors);
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "AbortError";
      console.error("Zharf video status transport failed", { code: timedOut ? "timeout" : "network_error" });
      return fail("ارتباط برای دریافت وضعیت ویدئو برقرار نشد.", timedOut ? 504 : 502, cors);
    } finally { clearTimeout(timeout); }
  }
  return fail("عملیات ویدئوی ژرف نامعتبر است.", 400, cors);
}
