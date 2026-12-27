import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://platform.zharf.ai/v1";
const BUCKET = "lokal-ai-images";
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
type Row = Record<string, unknown>;
const object = (value: unknown): Row | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
const json = (data: Row, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors,
  } });
const fail = (error: string, status: number, cors: HeadersInit) => json({ success: false, error }, status, cors);
const validUuid = (v: unknown): v is string => typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const ceilToman = (zharf: number) => Math.ceil(zharf * 1000 - 1e-9);
const MODELS: Record<string, { name: string; providerZharf: number; inputImageZharf: number; inputImagesIncluded: number; billingProviderZharf?: number; billingInputImagesIncluded?: number; quality?: string }> = {
  "muse-image-edit": { name: "Muse Image (image-to-image)", providerZharf: 5.0424, inputImageZharf: 0, inputImagesIncluded: 0 },
  "seedream-v5-5-edit": { name: "Seedream V5.5 (image-to-image)", providerZharf: 7.5636, inputImageZharf: 0.011999, inputImagesIncluded: 0, billingProviderZharf: 10.83, billingInputImagesIncluded: 1 },
  "grok-imagine-edit": { name: "Grok Imagine — Edit", providerZharf: 7.5636, inputImageZharf: 0.0023, inputImagesIncluded: 0 },
  "gpt-image-2-5-sunburst-edit": { name: "GPT Image 2.5 Sunburst (image-to-image)", providerZharf: 10.0848, inputImageZharf: 0.00966, inputImagesIncluded: 1, quality: "low" },
  "minimax-h3-image-edit": { name: "MiniMax H3 Image (image-to-image)", providerZharf: 15.1272, inputImageZharf: 0.019374, inputImagesIncluded: 1 },
};
function imageBytes(value: string): Uint8Array {
  const clean = value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const binary = atob(clean);
  if (!binary.length || binary.length > MAX_INPUT_BYTES) throw new Error("IMAGE_OUTPUT_SIZE_INVALID");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function imageType(bytes: Uint8Array): { mime: string; ext: string } {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  throw new Error("IMAGE_OUTPUT_SIGNATURE_INVALID");
}
async function resolveModel(apiKey: string, alias: string): Promise<Row> {
  const config = MODELS[alias];
  if (!config) throw new Error("IMAGE_EDIT_MODEL_NOT_CONFIGURED");
  const response = await fetch(BASE + "/models", {
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("IMAGE_EDIT_CATALOG_HTTP_" + response.status);
  const payload = object(await response.json()) || {};
  const models = Array.isArray(payload.data) ? payload.data.map(object).filter((item): item is Row => item !== null) : [];
  const row = models.find((item) => String(item.name || "") === config.name &&
    String(item.modality || "") === "text->image" && item.available !== false &&
    Array.isArray(item.operations) && item.operations.includes("edit") &&
    Array.isArray(item.supported_parameters) && item.supported_parameters.includes("response_format"));
  if (!row?.id) throw new Error("IMAGE_EDIT_MODEL_UNAVAILABLE");
  const pricing = object(row.pricing) || {};
  const tiers = Array.isArray(pricing.tiers) ? pricing.tiers.map(object).filter((item): item is Row => item !== null) : [];
  const selectedTier = config.quality
    ? tiers.find((item) => String(item.resolution || "") === "1K" &&
        String(item.quality || "") === config.quality && String(item.unit || "") === "image")
    : null;
  const catalogPrice = config.quality ? Number(selectedTier?.zharf) : Number(pricing.per_unit);
  const catalogInputImage = Number(pricing.input_image ?? 0);
  const catalogImagesIncluded = Number(pricing.input_images_included ?? 0);
  // Validate against the same current tariff used by the billing calculation.
  // Some models retain a legacy providerZharf value while billingProviderZharf
  // and billingInputImagesIncluded already contain the approved live tariff.
  const expectedProviderZharf = config.billingProviderZharf ?? config.providerZharf;
  const expectedImagesIncluded = config.billingInputImagesIncluded ?? config.inputImagesIncluded;
  if (String(pricing.media_unit || "") !== "image" || !Number.isFinite(catalogPrice) ||
      Math.abs(catalogPrice - expectedProviderZharf) > 0.001 ||
      !Number.isFinite(catalogInputImage) || catalogInputImage < 0 ||
      Math.abs(catalogInputImage - config.inputImageZharf) > 0.000001 ||
      catalogImagesIncluded !== expectedImagesIncluded) {
    throw new Error("IMAGE_EDIT_TARIFF_CHANGED");
  }
  return row;
}
async function spendableBalance(apiKey: string): Promise<number> {
  const response = await fetch(BASE + "/balance", {
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("ZHARF_BALANCE_HTTP_" + response.status);
  const payload = object(await response.json()) || {};
  const data = Number(payload.available ?? payload.balance);
  if (!Number.isFinite(data) || data < 0) throw new Error("ZHARF_BALANCE_RESPONSE_INVALID");
  return data;
}
async function signedUrl(db: SupabaseClient, path: string): Promise<string> {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error("IMAGE_EDIT_SIGNING_FAILED");
  return data.signedUrl;
}

async function markEditUnknown(db: SupabaseClient, jobId: string, requestId: string, code: string) {
  const { error } = await db.from("armex_image_edit_jobs").update({
    error_code: code.slice(0, 80), updated_at: new Date().toISOString(),
  }).eq("id", jobId).eq("request_id", requestId).eq("status", "processing").eq("locked_by", requestId);
  if (error) console.error("Zharf image edit ambiguity state persistence failed", { jobId, code: error.code });
}


export async function handleZharfImageEditApi(
  db: SupabaseClient, userId: string, body: Row, cors: HeadersInit,
): Promise<Response> {
  if (body.action === "zharf_image_edit_quote") {
    const alias = String(body.model || "");
    const config = MODELS[alias];
    const inputCount = Number(body.input_count);
    if (!config || !Number.isInteger(inputCount) || inputCount < 1 || inputCount > 3) {
      return fail("مدل یا تعداد تصاویر ورودی برای استعلام تعرفه معتبر نیست.", 400, cors);
    }
    const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
    if (!apiKey) return fail("اتصال امن سرویس تصویر روی سرور تنظیم نشده است.", 503, cors);
    let available: number;
    try {
      await resolveModel(apiKey, alias);
      available = await spendableBalance(apiKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : "provider_preflight_failed";
      if (message === "IMAGE_EDIT_TARIFF_CHANGED") return fail("تعرفه سرویس‌دهنده تغییر کرده است؛ این مدل تا بررسی تعرفه متوقف شد.", 409, cors);
      return fail("تعرفه زنده یا اعتبار قابل‌مصرف سرویس‌دهنده قابل تأیید نیست.", 503, cors);
    }
    const providerCostZharf = (config.billingProviderZharf ?? config.providerZharf) +
      Math.max(0, inputCount - (config.billingInputImagesIncluded ?? config.inputImagesIncluded)) * config.inputImageZharf;
    if (available + 1e-9 < providerCostZharf) return fail("اعتبار قابل‌مصرف سرویس‌دهنده برای این ویرایش کافی نیست.", 402, cors);
    return json({
      success: true, model: alias, input_count: inputCount,
      provider_cost_zharf: providerCostZharf,
      price_toman: ceilToman(providerCostZharf) + 5000,
      markup_toman: 5000,
    }, 200, cors);
  }

  const requestId = validUuid(body.request_id) ? body.request_id : "";
  if (!requestId) return fail("شناسه درخواست ویرایش معتبر نیست.", 400, cors);

  // Recover by idempotency key before validating transient form data. A mobile
  // reload can lose attachment metadata even though the paid job was already
  // reserved; never let that cause a second provider submission.
  const { data: existingJob, error: existingJobError } = await db.from("armex_image_edit_jobs")
    .select("id,status,error_code").eq("user_id", userId).eq("request_id", requestId).maybeSingle();
  if (existingJobError) return fail("وضعیت درخواست قبلی قابل بررسی نیست؛ برای جلوگیری از تولید تکراری، دوباره ارسال نکن.", 503, cors);
  if (existingJob) return json({ success: true, duplicate: true, job: {
    id: existingJob.id, status: existingJob.status, error_code: existingJob.error_code,
  } }, 202, cors);
  if (body.recovery_check === true) return json({ success: true, request_not_found: true, request_id: requestId }, 200, cors);

  const alias = String(body.model || "");
  const config = MODELS[alias];
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const attachmentIds = Array.isArray(body.attachment_ids) ? body.attachment_ids : [];
  const conversationId = body.conversation_id;
  if (!config || !prompt || prompt.length > 1600 ||
      !validUuid(conversationId) || attachmentIds.length < 1 || attachmentIds.length > 3 ||
      attachmentIds.some((id) => !validUuid(id))) {
    return fail("مدل، متن یا تصاویر ورودی برای ویرایش معتبر نیستند.", 400, cors);
  }
  const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
  if (!apiKey) return fail("اتصال امن سرویس تصویر روی سرور تنظیم نشده است.", 503, cors);
  let providerModel: Row;
  let available: number;
  try {
    [providerModel, available] = await Promise.all([resolveModel(apiKey, alias), spendableBalance(apiKey)]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "provider_preflight_failed";
    if (message === "IMAGE_EDIT_TARIFF_CHANGED") return fail("تعرفه سرویس‌دهنده تغییر کرده است؛ برای جلوگیری از کسر مبلغ نامعتبر، این مدل فعلاً متوقف شد.", 409, cors);
    return fail("مدل یا اعتبار قابل‌مصرف سرویس‌دهنده قابل تأیید نیست؛ هیچ اعتباری از کیف پول رزرو نشد.", 503, cors);
  }
  const providerCostZharf = (config.billingProviderZharf ?? config.providerZharf) +
    Math.max(0, attachmentIds.length - (config.billingInputImagesIncluded ?? config.inputImagesIncluded)) * config.inputImageZharf;
  if (available + 1e-9 < providerCostZharf) {
    return fail("اعتبار قابل‌مصرف کلید سرویس‌دهنده برای این ویرایش کافی نیست؛ هیچ اعتباری از کیف پول رزرو نشد.", 402, cors);
  }
  const { data: attachments, error: attachmentError } = await db.from("armex_chat_attachments")
    .select("id,storage_path,mime_type,status")
    .in("id", attachmentIds as string[]).eq("user_id", userId)
    .eq("conversation_id", conversationId).eq("status", "ready");
  if (attachmentError || !attachments || attachments.length !== attachmentIds.length) {
    return fail("یک یا چند تصویر در گفتگوی فعلی پیدا نشد یا هنوز آماده نیست.", 404, cors);
  }
  const ordered = (attachmentIds as string[]).map((id) => attachments.find((item) => item.id === id)).filter(Boolean);
  const images: Array<{ bytes: Uint8Array; mime: string; ext: string }> = [];
  for (let index = 0; index < ordered.length; index++) {
    const attachment = ordered[index]!;
    const mime = String(attachment.mime_type || "");
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) return fail("فقط تصاویر JPG، PNG و WebP پشتیبانی می‌شوند.", 415, cors);
    const { data: file, error } = await db.storage.from("lokal-chat-media").download(String(attachment.storage_path));
    if (error || !file || file.size <= 0 || file.size > MAX_INPUT_BYTES) return fail("دریافت تصویر شماره " + (index + 1) + " ناموفق بود یا حجم آن بیش از ۲۰ مگابایت است.", 413, cors);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const valid = mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : mime === "image/png" ? bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      : bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
    if (!valid) return fail("محتوای یکی از تصاویر با فرمت اعلام‌شده مطابقت ندارد.", 415, cors);
    images.push({ bytes, mime, ext: mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg" });
  }
  const inputPaths: string[] = [];
  for (let index = 0; index < images.length; index++) {
    const image = images[index];
    const path = userId + "/edit/" + requestId + "-" + crypto.randomUUID() + "-" + index + "-input." + image.ext;
    const { error } = await db.storage.from(BUCKET).upload(path, image.bytes, { contentType: image.mime, upsert: false, cacheControl: "3600" });
    if (error) {
      if (inputPaths.length) await db.storage.from(BUCKET).remove(inputPaths);
      return fail("ذخیره امن تصویر ورودی ناموفق بود.", 503, cors);
    }
    inputPaths.push(path);
  }
  const finalToman = ceilToman(providerCostZharf) + 5000;
  const { data: reservation, error: reserveError } = await db.rpc("armex_enqueue_zharf_image_edit", {
    p_user_id: userId, p_request_id: requestId, p_prompt: prompt, p_model: alias,
    p_input_storage_paths: inputPaths, p_reserved_toman: finalToman,
  });
  if (reserveError) {
    return fail("پاسخ رزرو اعتبار قطعی نیست؛ تصاویر ورودی حفظ شده‌اند. وضعیت کیف پول را بررسی کن و درخواست تازه‌ای نساز.", 503, cors);
  }
  if (!reservation?.success) {
    if (inputPaths.length) await db.storage.from(BUCKET).remove(inputPaths);
    if (reservation?.code === "insufficient_credits") return fail("موجودی اعتبار ویرایش تصویر کافی نیست.", 402, cors);
    return fail("رزرو امن اعتبار ویرایش تصویر انجام نشد.", 409, cors);
  }
  const jobId = String(reservation.job_id || "");
  if (!validUuid(jobId)) return fail("شناسه رزرو ویرایش معتبر نیست.", 500, cors);
  if (reservation.duplicate) {
    if (inputPaths.length) await db.storage.from(BUCKET).remove(inputPaths);
    return json({ success: true, duplicate: true, job: { id: jobId, status: reservation.status || "processing" } }, 202, cors);
  }
  const processEdit = async (): Promise<Response> => {
    try {
    const form = new FormData();
    form.set("model", String(providerModel.id));
    form.set("prompt", prompt);
    form.set("n", "1");
    form.set("response_format", "b64_json");
    if (config.quality) form.set("quality", config.quality);
    for (let index = 0; index < images.length; index++) {
      const item = images[index];
      form.append("image", new Blob([new Uint8Array(item.bytes).buffer as ArrayBuffer], { type: item.mime }), "reference-" + (index + 1) + "." + item.ext);
    }
    const response = await fetch(BASE + "/images/edits", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json", "Idempotency-Key": jobId },
      body: form,
      signal: AbortSignal.timeout(130000),
    });
    const raw = await response.text();
    let result: unknown = null;
    try { result = JSON.parse(raw); } catch { result = null; }
    if (!response.ok) {
      const root = object(result), err = object(root?.error) || root || {};
      const code = typeof err.code === "string" ? err.code.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60) : "";
      const definitive = response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status);
      if (definitive) {
        await db.rpc("armex_fail_zharf_image_edit", { p_job_id: jobId, p_request_id: requestId, p_error_code: "provider_rejected_" + response.status + "_" + (code || "request") });
        await db.storage.from(BUCKET).remove(inputPaths);
        return fail("سرویس‌دهنده درخواست ویرایش را نپذیرفت؛ اعتبار رزروشده برگشت داده شد.", 502, cors);
      }
      await markEditUnknown(db, jobId, requestId, "provider_submission_unknown");
      return json({ success: false, error_code: "provider_submission_unknown", job: { id: jobId, status: "processing" },
        error: "پاسخ قطعی از سرویس‌دهنده دریافت نشد؛ اعتبار رزروشده حفظ شده است و درخواست را دوباره ارسال نکن." }, 202, cors);
    }
    const root = object(result) || {};
    const data = Array.isArray(root.data) ? object(root.data[0]) : null;
    const encoded = data?.b64_json ?? data?.image ?? root.b64_json;
    let bytes: Uint8Array;
    if (typeof encoded === "string" && encoded) {
      bytes = imageBytes(encoded);
    } else {
      const outputUrl = typeof data?.url === "string" ? data.url : "";
      if (!outputUrl) {
        await markEditUnknown(db, jobId, requestId, "provider_output_unverified");
        return json({ success: false, error_code: "provider_output_unverified", job: { id: jobId, status: "processing" },
          error: "پاسخ موفق بود اما فایل خروجی قابل تأیید نیست؛ اعتبار رزروشده حفظ شده است." }, 202, cors);
      }
      const parsedUrl = new URL(outputUrl, BASE + "/");
      if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "platform.zharf.ai" || !parsedUrl.pathname.startsWith("/v1/")) throw new Error("UNTRUSTED_IMAGE_EDIT_ARTIFACT_URL");
      const outputResponse = await fetch(parsedUrl.toString(), { headers: { Accept: "image/*" }, signal: AbortSignal.timeout(30000) });
      if (!outputResponse.ok) throw new Error("IMAGE_EDIT_OUTPUT_DOWNLOAD_HTTP_" + outputResponse.status);
      if (new URL(outputResponse.url).origin !== "https://platform.zharf.ai") throw new Error("UNTRUSTED_IMAGE_EDIT_ARTIFACT_REDIRECT");
      const mime = (outputResponse.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) throw new Error("IMAGE_EDIT_ARTIFACT_MIME_INVALID");
      const contentLength = Number(outputResponse.headers.get("content-length") || 0);
      if (contentLength > MAX_INPUT_BYTES) throw new Error("IMAGE_EDIT_OUTPUT_SIZE_INVALID");
      const outputBuffer = new Uint8Array(await outputResponse.arrayBuffer());
      if (!outputBuffer.length || outputBuffer.length > MAX_INPUT_BYTES) throw new Error("IMAGE_EDIT_OUTPUT_SIZE_INVALID");
      bytes = outputBuffer;
    }
    const type = imageType(bytes);
    const outputPath = userId + "/edit/" + requestId + "-output." + type.ext;
    const { error: uploadError } = await db.storage.from(BUCKET).upload(outputPath, bytes, {
      contentType: type.mime, upsert: false, cacheControl: "3600",
    });
    if (uploadError) {
      await markEditUnknown(db, jobId, requestId, "private_storage_failed");
      return json({ success: false, error_code: "private_storage_failed", job: { id: jobId, status: "processing" },
        error: "ویرایش انجام شد اما ذخیره خصوصی خروجی تأیید نشد؛ اعتبار رزروشده حفظ شده است." }, 202, cors);
    }
    const { data: completed, error: completeError } = await db.rpc("armex_complete_zharf_image_edit", {
      p_job_id: jobId, p_request_id: requestId, p_output_storage_paths: [outputPath],
    });
    if (completeError || completed !== true) {
      await db.storage.from(BUCKET).remove([outputPath]);
      await markEditUnknown(db, jobId, requestId, "completion_not_confirmed");
      return json({ success: false, error_code: "completion_not_confirmed", job: { id: jobId, status: "processing" },
        error: "خروجی ساخته شد اما ثبت نهایی آن تأیید نشد؛ اعتبار رزروشده حفظ شده است." }, 202, cors);
    }
    const { data: job } = await db.from("armex_image_edit_jobs").select("id,status").eq("id", jobId).eq("user_id", userId).maybeSingle();
    return json({ success: true, job: { id: jobId, status: job?.status || "completed" }, model: alias,
      credits_charged: finalToman, input_count: images.length }, 202, cors);
    } catch (error) {
      console.error("Zharf image edit submission unknown", {
        jobId, model: alias, code: error instanceof Error ? error.name : "unknown",
      });
      await markEditUnknown(db, jobId, requestId, "submission_transport_unknown");
      return json({ success: false, error_code: "submission_transport_unknown", job: { id: jobId, status: "processing" },
        error: "نتیجه ارسال به سرویس‌دهنده مشخص نیست؛ اعتبار رزروشده حفظ شده و درخواست را دوباره نفرست." }, 202, cors);
    }
  };
  const task = processEdit();
  const runtime = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } }).EdgeRuntime;
  if (typeof runtime?.waitUntil === "function") {
    runtime.waitUntil(task);
    console.info("Zharf image edit background task dispatched", { jobId, model: alias, inputCount: images.length });
    return json({ success: true, job: { id: jobId, status: "processing" }, model: alias,
      credits_charged: finalToman, input_count: images.length }, 202, cors);
  }
  return await task;
}
