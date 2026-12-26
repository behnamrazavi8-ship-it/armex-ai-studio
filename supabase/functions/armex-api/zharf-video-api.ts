import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  ceilDecimalProduct,
  fetchZharfVideoCatalog,
  findAvailableVideoModel,
  modelType,
  providerCostForModel,
  providerResolutionPayload,
  validateVideoSelection,
  ALLOWED_VIDEO_MODELS as ALLOWED_MODELS,
  VIDEO_MARKUP_TOMAN as MARKUP_TOMAN,
} from "../_shared/zharf-video-catalog.js";

const BASE_URL = "https://platform.zharf.ai/v1";
const BUCKET = "lokal-zharf-videos";
const buildV2VProviderPrompt = (model: string, prompt: string) => {
  const persian = /[\\u0600-\\u06FF]/.test(prompt);
  const movementRequested = /(?:حرکت|راه\\s*بیفت|برود|بره|رانند|جلو\\s*بر|عقب\\s*بر|پرواز|\\bin motion\\b|\\bmove(?:s|d|ment|ing)?\\b|\\bdriv(?:e|es|en|ing)\\b|\\bwalk(?:s|ed|ing)?\\b|\\brun(?:s|ning)?\\b|\\bfly(?:ing)?\\b)/i.test(prompt);
  const modelGuidance: Record<string, string> = {
    "flux-video-edit": "Perform a genuine temporal video-to-video edit on the supplied clip. Do not return a still-image treatment, sharpening-only pass, resolution-only change, or near-identical clip. Preserve the original scene and change only what the instruction requests.",
    "gemini-omni-flash-1-1-video-edit": "Use the supplied source clip as the temporal reference for every frame. Apply the requested edit consistently across the clip; do not treat the source as a single still image or return an unchanged enhancement.",
    "grok-imagine-video-edit": "Apply the requested change visibly to the source video over time. Preserve all parts of the source video that the instruction does not ask to change."
  };
  const languageGuidance = persian
    ? "The user's instruction below is written in Persian. Interpret its meaning accurately (translate internally if needed), then execute the requested visual change in the video. Do not replace the requested edit with generic enhancement."
    : "Follow the user's instruction literally as a video edit, preserving the source clip's temporal continuity.";
  const motionGuidance = movementRequested
    ? "MOTION REQUIREMENT: animate the requested subject itself through the scene with clear, continuous displacement over multiple frames. If the subject is a vehicle, move the entire vehicle body along a visible path; wheel rotation and motion blur alone do not satisfy a request to move. Keep motion physically coherent and preserve the camera framing unless the instruction asks otherwise."
    : "";
  return [modelGuidance[model] || "Edit the supplied source video itself.", languageGuidance, motionGuidance, "USER INSTRUCTION:", prompt].filter(Boolean).join("\\n\\n");
};

const MAX_PROMPT_CHARS = 1800;

const json = (data: Record<string, unknown>, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors } });
const fail = (error: string, status: number, cors: HeadersInit) => json({ success: false, error }, status, cors);
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const hasVideoSignature = (bytes: Uint8Array, mime: string) => mime === "video/mp4"
  ? bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp"
  : mime === "video/webm"
    ? bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
    : false;
const validUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const catalog = async () => await fetchZharfVideoCatalog({ timeoutMs: 12000 });
const providerData = (payload: unknown) => {
  const root = record(payload);
  return record(root?.data) ?? root;
};
const providerErrorDetails = (payload: unknown) => {
  const root = record(payload);
  const error = record(root?.error) ?? record(record(root?.data)?.error) ?? root;
  const rawCode = error?.code ?? error?.type ?? root?.code ?? root?.type;
  const rawMessage = error?.message ?? error?.message_fa ?? error?.message_en ?? error?.detail ?? root?.message ?? root?.message_fa ?? root?.message_en ?? root?.detail;
  const code = typeof rawCode === "string" ? rawCode.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60) : "";
  const message = typeof rawMessage === "string"
    ? rawMessage.replace(/https?:\/\/\S+/gi, "[link]")
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .replace(/(api[_-]?key|token|secret)\s*[:=]\s*[^,\s]+/gi, "$1=[redacted]")
      .replace(/[\r\n\t]+/g, " ").slice(0, 240)
    : "";
  return { code, message };
};

// Log allow-listed response metadata only; never log prompts, credentials, or signed URLs.
const providerSubmissionDiagnostics = (response: Response, payload: unknown, localJobId: string, providerId = "") => {
  const root = record(payload), data = record(root?.data);
  const rawRequestId = response.headers.get("x-request-id") || response.headers.get("request-id") || response.headers.get("x-correlation-id") || "";
  const providerRequestId = /^[A-Za-z0-9._:-]{1,120}$/.test(rawRequestId) ? rawRequestId : "";
  return {
    localJobId, idempotencyKey: localJobId, httpStatus: response.status,
    contentType: (response.headers.get("content-type") || "").split(";")[0].slice(0, 80),
    providerRequestId: providerRequestId || "not_provided",
    responseKeys: root ? Object.keys(root).filter((key) => /^[A-Za-z0-9_.-]{1,40}$/.test(key)).slice(0, 20) : [],
    dataKeys: data ? Object.keys(data).filter((key) => /^[A-Za-z0-9_.-]{1,40}$/.test(key)).slice(0, 20) : [],
    providerIdPresent: Boolean(providerId || safeJobId(data?.id) || safeJobId(root?.id)),
    providerId: providerId || safeJobId(data?.id) || safeJobId(root?.id) || "missing_or_invalid",
    providerStatus: typeof (data?.status ?? root?.status) === "string" ? String(data?.status ?? root?.status).slice(0, 40) : "not_provided",
    providerModel: typeof (data?.model ?? root?.model) === "string" ? String(data?.model ?? root?.model).slice(0, 100) : "not_provided",
    estimatedCostPresent: data?.estimated_cost_zharf !== undefined || root?.estimated_cost_zharf !== undefined,
    maximumCostPresent: data?.max_cost_zharf !== undefined || root?.max_cost_zharf !== undefined,
  };
};

async function markSubmissionUnknown(db: SupabaseClient, localJobId: string, errorCode: string): Promise<boolean> {
  const rpc = await db.rpc("armex_mark_zharf_video_submission", {
    p_job_id: localJobId, p_status: "submission_unknown", p_error_code: errorCode,
  });
  if (!rpc.error && rpc.data === true) return true;
  const fallback = await db.from("armex_zharf_video_jobs")
    .update({ status: "submission_unknown", error_code: errorCode, updated_at: new Date().toISOString() })
    .eq("id", localJobId).in("status", ["submitting", "submission_unknown"])
    .select("id").maybeSingle();
  const confirmed = !fallback.error && Boolean(fallback.data?.id);
  if (!confirmed) console.error("Zharf unresolved submission state persistence failed", {
    localJobId, errorCode,
    rpcCode: String((rpc.error as { code?: string } | null)?.code || "rpc_false"),
    fallbackCode: String((fallback.error as { code?: string } | null)?.code || "no_row_updated"),
  });
  return confirmed;
}
const terminalStatus = (value: string) => ["succeeded", "failed", "canceled", "cancelled", "expired"].includes(value);
const statusValue = (value: unknown) => typeof value === "string" ? value.toLowerCase() : "unknown";
const safeJobId = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value) ? value : "";
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const validInputVideoPath = (userId: string, value: unknown): value is string =>
  typeof value === "string" && new RegExp("^" + userId + "/input/" + VIDEO_UUID + "\\.mp4$", "i").test(value);

async function removeInputVideo(db: SupabaseClient, userId: string, path: unknown) {
  if (!validInputVideoPath(userId, path)) return;
  await db.storage.from(BUCKET).remove([path]);
}

async function cleanupInputVideo(db: SupabaseClient, userId: string, job: Record<string, unknown>) {
  const params = record(job.parameters);
  await removeInputVideo(db, userId, params?.input_video_path);
}

async function createVideoUpload(db: SupabaseClient, userId: string, body: Record<string, unknown> | null, cors: HeadersInit) {
  const size = Number(body?.size_bytes);
  if (body?.mime_type !== "video/mp4" || !Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_BYTES) {
    return fail("ویدئو باید MP4 و حداکثر ۵۰ مگابایت باشد.", 400, cors);
  }
  const path = userId + "/input/" + crypto.randomUUID() + ".mp4";
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.token) return fail("مجوز آپلود امن ویدئو صادر نشد.", 503, cors);
  return json({ success: true, bucket: BUCKET, path, token: data.token, max_size_bytes: MAX_VIDEO_BYTES }, 200, cors);
}

async function deleteVideoUpload(db: SupabaseClient, userId: string, body: Record<string, unknown> | null, cors: HeadersInit) {
  const path = body?.input_video_path;
  if (!validInputVideoPath(userId, path)) return fail("مسیر ویدئوی ورودی معتبر نیست.", 400, cors);
  const { error } = await db.storage.from(BUCKET).remove([path]);
  if (error) return fail("پاک‌سازی فایل موقت ویدئو ناموفق بود.", 503, cors);
  return json({ success: true }, 200, cors);
}

async function providerRequest(apiKey: string, path: string, init: RequestInit = {}) {
  return await fetch(BASE_URL + path, {
    ...init,
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json", ...(init.headers || {}) },
    signal: init.signal || AbortSignal.timeout(30000),
  });
}

/** Compare the provider's available ZHARF balance to a whole-toman quote without float rounding. */
function providerBalanceCoversToman(availableZharf: unknown, requiredToman: number): boolean | null {
  if (!Number.isSafeInteger(requiredToman) || requiredToman < 0) return null;
  const match = String(availableZharf ?? "").trim().toLowerCase()
    .match(/^([+]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);
  if (!match || (match[3] || "").length > 24) return null;
  const exponent = Number(match[4] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 24) return null;
  let digits = BigInt((match[2] + (match[3] || "")) || "0");
  let scale = (match[3] || "").length - exponent;
  if (scale < 0) { digits *= 10n ** BigInt(-scale); scale = 0; }
  return digits * 1000n >= BigInt(requiredToman) * (10n ** BigInt(scale));
}

async function quote(body: Record<string, unknown>, cors: HeadersInit) {
  const model = typeof body.model === "string" ? body.model : "";
  const duration = Number(body.duration_seconds);
  const resolution = typeof body.resolution === "string" ? body.resolution : "";
  if (!ALLOWED_MODELS.has(model) || !Number.isInteger(duration) || duration <= 0) {
    return fail("مدل یا مدت انتخاب‌شده معتبر نیست.", 400, cors);
  }
  try {
    const live = await catalog();
    const row = findAvailableVideoModel(live, model);
    const selection = validateVideoSelection(row, { duration_seconds: duration, resolution });
    if (!selection.ok) {
      const message = selection.code === "DURATION_UNSUPPORTED"
        ? "مدت انتخاب‌شده برای این مدل پشتیبانی نمی‌شود."
        : selection.code === "PARAMETER_SCHEMA_INCOMPLETE"
          ? "تعریف پارامترهای این مدل در کاتالوگ کامل نیست؛ درخواست متوقف شد."
          : "وضوح یا پارامتر انتخاب‌شده برای این مدل معتبر نیست.";
      return fail(message, selection.code === "DURATION_UNSUPPORTED" ? 400 : 503, cors);
    }
    const pricing = record(row.pricing);
    const providerCost = providerCostForModel(model, pricing || {}, duration, resolution);
    if (providerCost === null || !Number.isSafeInteger(providerCost)) return fail("تعرفهٔ معتبر برای این مدت از سامانه دریافت نشد.", 503, cors);
    return json({
      success: true, provider: "zharf", model, duration_seconds: duration, resolution: resolution || null,
      provider_cost_toman: providerCost, markup_toman: MARKUP_TOMAN,
      price_toman: providerCost + MARKUP_TOMAN, currency: "TOMAN",
      prices_valid_until: typeof live.root?.prices_valid_until === "string" ? live.root.prices_valid_until : null,
      model_params: record(row.params) || {}, pricing_source: "live_zharf_model_catalog",
    }, 200, cors);
  } catch (error) {
    console.warn("Zharf quote unavailable", { code: error instanceof Error ? error.message.slice(0, 100) : "unknown" });
    return fail("دریافت تعرفهٔ زندهٔ سامانه ممکن نشد؛ قیمت حدسی اعلام نمی‌شود.", 503, cors);
  }
}

async function refundJob(db: SupabaseClient, id: string, status: "failed" | "canceled" | "expired", reason: string) {
  const { data, error } = await db.rpc("armex_fail_zharf_video_job", {
    p_job_id: id, p_terminal_status: status, p_error_code: reason.slice(0, 80),
  });
  if (error || data !== true) throw new Error("Zharf refund could not be confirmed");
}

async function storeCompletedVideo(db: SupabaseClient, userId: string, job: Record<string, unknown>, provider: Record<string, unknown>) {
  const usage = record(provider.usage);
  const cost = Number(usage?.cost_zharf);
  if (!Number.isFinite(cost) || cost < 0) throw new Error("PROVIDER_FINAL_COST_MISSING");
  const providerId = String(job.provider_job_id || "");
  const contentResponse = await providerRequest(String(Deno.env.get("ZHARF_API_KEY") || ""), 
    "/video/generations/" + encodeURIComponent(providerId) + "/content/0",
    { method: "GET", redirect: "follow", signal: AbortSignal.timeout(60000) });
  if (!contentResponse.ok) {
    const contentType = (contentResponse.headers.get("content-type") || "").split(";")[0].slice(0, 100);
    const responseText = await contentResponse.text().catch(() => "");
    let errorPayload: unknown = null;
    try { errorPayload = JSON.parse(responseText.slice(0, 4096)); } catch {
      errorPayload = responseText ? { message: responseText.slice(0, 4096) } : null;
    }
    const details = providerErrorDetails(errorPayload);
    console.warn("Zharf video content download rejected", {
      status: contentResponse.status,
      contentType: contentType || "not_provided",
      providerCode: details.code || "not_provided",
      providerMessage: details.message || "not_provided",
      providerJobIdPresent: Boolean(providerId),
    });
    throw new Error("PROVIDER_VIDEO_DOWNLOAD_FAILED_HTTP_" + contentResponse.status);
  }
  const mime = (contentResponse.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (!["video/mp4", "video/webm"].includes(mime)) throw new Error("PROVIDER_VIDEO_MIME_INVALID");
  const declaredLength = Number(contentResponse.headers.get("content-length") || 0);
  if (declaredLength > 50 * 1024 * 1024) throw new Error("PROVIDER_VIDEO_SIZE_INVALID");
  const bytes = new Uint8Array(await contentResponse.arrayBuffer());
  if (!bytes.length || bytes.length > 50 * 1024 * 1024) throw new Error("PROVIDER_VIDEO_SIZE_INVALID");
  if (!hasVideoSignature(bytes, mime)) throw new Error("PROVIDER_VIDEO_SIGNATURE_INVALID");
  const blob = new Blob([bytes], { type: mime });
  const ext = mime === "video/webm" ? "webm" : "mp4";
  const path = userId + "/" + String(job.id) + "." + ext;
  const { error: uploadError } = await db.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  if (uploadError && !String(uploadError.message || "").toLowerCase().includes("already exists")) {
    throw new Error("PRIVATE_VIDEO_STORAGE_FAILED");
  }
  const { data: settled, error: settleError } = await db.rpc("armex_settle_zharf_video_job", {
    p_job_id: job.id, p_provider_cost_zharf: cost, p_storage_path: path, p_mime_type: mime,
  });
  if (settleError || !settled?.success) {
    if (settled?.code === "billing_review") return { billing_review: true, path, mime, final_cost_toman: settled.final_cost_toman };
    throw new Error("VIDEO_SETTLEMENT_FAILED");
  }
  return { billing_review: false, path, mime, final_cost_toman: settled.final_cost_toman };
}

function zharfTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value < 10_000_000_000 ? value * 1000 : value;
    return Number.isFinite(millis) ? millis : null;
  }
  if (typeof value === "string" && value.length <= 64) {
    const millis = Date.parse(value);
    return Number.isFinite(millis) ? millis : null;
  }
  return null;
}

function safeZharfGeneration(value: unknown): Record<string, unknown> | null {
  const row = record(value);
  if (!row) return null;
  const id = safeJobId(row.id);
  const model = typeof row.model === "string" ? row.model : "";
  const prompt = typeof row.prompt === "string" ? row.prompt.trim() : "";
  const createdAt = zharfTimestamp(row.created_at ?? row.createdAt ?? row.created);
  if (!id || !ALLOWED_MODELS.has(model) || !prompt || !createdAt) return null;
  return { id, model, prompt, createdAt, status: statusValue(row.status) };
}

// Read-only provider lookup; attach an ID only for a one-to-one exact prompt/model/time match.
// Ambiguous matches are deliberately left reserved and blocked for manual review.
async function reconcileUnknownSubmissions(db: SupabaseClient, userId: string, apiKey: string) {
  const { data: localRows, error: localError } = await db.from("armex_zharf_video_jobs")
    .select("id,prompt,model,created_at,status")
    .eq("user_id", userId)
    .in("status", ["submitting", "submission_unknown"])
    .is("provider_job_id", null)
    .order("created_at", { ascending: true })
    .limit(20);
  if (localError || !localRows?.length) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(BASE_URL + "/video/generations", {
      method: "GET",
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn("Zharf reconciliation list unavailable", { status: response.status });
      return;
    }
    const payload: unknown = await response.json();
    const root = record(payload);
    const containers = [root, record(root?.data), record(root?.result), record(record(root?.data)?.result)]
      .filter((item): item is Record<string, unknown> => item !== null);
    const rows = Array.isArray(payload) ? payload : containers
      .flatMap((container) => [container.generations, container.items, container.requests, container.results, container.data])
      .find((value) => Array.isArray(value)) || null;
    if (!rows) {
      console.warn("Zharf reconciliation response shape unexpected");
      return;
    }
    const generations = rows.map(safeZharfGeneration)
      .filter((item): item is Record<string, unknown> => item !== null).slice(0, 100);
    const now = Date.now();
    type LocalMatch = { job: Record<string, unknown>; prompt: string; model: string; createdAt: number };
    const localJobs: LocalMatch[] = (localRows as Record<string, unknown>[]).map((job) => ({
      job,
      prompt: String(job.prompt || "").trim(),
      model: String(job.model || ""),
      createdAt: Date.parse(String(job.created_at || "")),
    })).filter((item) => item.prompt && item.model && Number.isFinite(item.createdAt));
    // Older unresolved submissions must remain recoverable. Match within 30 days,
    // but only by a mutual nearest timestamp so repeated prompts cannot cross-link.
    const windowMs = 30 * 24 * 60 * 60 * 1000;
    const remainingJobs = new Set<LocalMatch>(localJobs);
    const remainingGenerations = new Set<Record<string, unknown>>(
      generations.filter((item) => Number(item.createdAt) <= now + 60 * 1000)
    );
    const recovered = new Set<string>();
    while (remainingJobs.size && remainingGenerations.size) {
      const jobNearest = new Map<LocalMatch, { candidate: Record<string, unknown>; distance: number }>();
      for (const item of remainingJobs) {
        const matches = [...remainingGenerations].filter((candidate) =>
          candidate.model === item.model && candidate.prompt === item.prompt &&
          Math.abs(Number(candidate.createdAt) - item.createdAt) <= windowMs
        ).map((candidate) => ({ candidate, distance: Math.abs(Number(candidate.createdAt) - item.createdAt) }))
          .sort((a, b) => a.distance - b.distance);
        if (matches.length && (matches.length === 1 || matches[0].distance < matches[1].distance)) {
          jobNearest.set(item, matches[0]);
        }
      }
      const generationNearest = new Map<Record<string, unknown>, { item: LocalMatch; distance: number }>();
      for (const candidate of remainingGenerations) {
        const matches = [...remainingJobs].filter((item) =>
          candidate.model === item.model && candidate.prompt === item.prompt &&
          Math.abs(Number(candidate.createdAt) - item.createdAt) <= windowMs
        ).map((item) => ({ item, distance: Math.abs(Number(candidate.createdAt) - item.createdAt) }))
          .sort((a, b) => a.distance - b.distance);
        if (matches.length && (matches.length === 1 || matches[0].distance < matches[1].distance)) {
          generationNearest.set(candidate, matches[0]);
        }
      }
      const pairs = [...jobNearest.entries()].filter(([item, nearest]) =>
        generationNearest.get(nearest.candidate)?.item === item
      );
      if (!pairs.length) break;
      for (const [item, nearest] of pairs) {
        const localId = String(item.job.id || "");
        const providerId = String(nearest.candidate.id || "");
        if (!validUuid(localId) || !safeJobId(providerId)) continue;
        const { data: attached, error: attachError } = await db.rpc("armex_attach_zharf_video_provider_id", {
          p_job_id: localId, p_provider_job_id: providerId,
        });
        if (attachError || attached !== true) {
          console.warn("Zharf reconciliation ID attach skipped", { localId, code: attachError?.code || "not_attached" });
          continue;
        }
        recovered.add(localId);
        remainingJobs.delete(item);
        remainingGenerations.delete(nearest.candidate);
      }
    }
    if (recovered.size) console.info("Zharf unresolved provider IDs reconciled", { count: recovered.size });
  } catch (error) {
    console.warn("Zharf reconciliation request failed", { code: error instanceof Error ? error.name : "unknown" });
  } finally {
    clearTimeout(timeout);
  }
}

function transientStatusResponse(local: Record<string, unknown>, cors: HeadersInit, message: string) {
  const params = record(local.parameters) || {};
  const rawProgress = params._lokal_progress_percent;
  const progress = typeof rawProgress === "number" && Number.isFinite(rawProgress)
    ? Math.max(0, Math.min(99, rawProgress))
    : null;
  return json({ success: true, job: {
    id: local.id, status: local.status || "processing",
    provider_job_confirmed: Boolean(local.provider_job_id),
    progress_stage: params._lokal_progress_stage || "provider_processing",
    progress_percent: progress,
    transient_status_error: true,
    message,
  } }, 200, cors);
}

async function statusForUser(db: SupabaseClient, userId: string, jobId: string, apiKey: string, cors: HeadersInit) {
  if (!validUuid(jobId)) return fail("شناسهٔ درخواست معتبر نیست.", 400, cors);
  let { data: local, error } = await db.from("armex_zharf_video_jobs").select("*").eq("id", jobId).eq("user_id", userId).maybeSingle();
  if (error || !local) return fail("درخواست ویدئو پیدا نشد.", 404, cors);
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(String(local.created_at || ""))) / 1000));
  const needsManualReview = Number.isFinite(elapsedSeconds) && elapsedSeconds >= 15 * 60;
  if (local.worker_lease_until && new Date(String(local.worker_lease_until)).getTime() > Date.now() &&
      !["completed", "failed", "canceled", "expired", "billing_review"].includes(String(local.status))) {
    return json({ success: true, job: {
      id: local.id, status: local.status, error_code: local.error_code,
      provider_job_confirmed: Boolean(local.provider_job_id),
      elapsed_seconds: elapsedSeconds, needs_manual_review: needsManualReview,
      reserved_toman: local.reserved_toman,
      provider_estimated_cost_toman: local.provider_estimated_cost_zharf === null ? null : ceilDecimalProduct(local.provider_estimated_cost_zharf, 1000),
      provider_max_cost_toman: local.provider_max_cost_zharf === null ? null : ceilDecimalProduct(local.provider_max_cost_zharf, 1000),
      progress_stage: record(local.parameters)?._lokal_progress_stage || "provider_check",
      progress_percent: Number.isFinite(Number(record(local.parameters)?._lokal_progress_percent)) ? Number(record(local.parameters)?._lokal_progress_percent) : null,
      message: needsManualReview
        ? "تولید از ۱۵ دقیقه گذشته است؛ Worker پس‌زمینه هنوز وضعیت سرویس‌دهنده را بررسی می‌کند. درخواست جدید ارسال نکن."
        : "ویدئو در پردازش پس‌زمینه در حال ساخت، دریافت یا ذخیره است.",
    } }, 200, cors);
  }
  if (local.status === "billing_review" && local.provider_cost_zharf !== null && local.output_storage_path) {
    const retried = await db.rpc("armex_settle_zharf_video_job", {
      p_job_id: local.id, p_provider_cost_zharf: local.provider_cost_zharf,
      p_storage_path: local.output_storage_path, p_mime_type: local.output_mime_type,
    });
    if (!retried.error && retried.data?.success) {
      const refreshed = await db.from("armex_zharf_video_jobs").select("*").eq("id", jobId).eq("user_id", userId).maybeSingle();
      if (refreshed.data) local = refreshed.data;
    }
  }
  if (["completed", "failed", "canceled", "expired", "billing_review"].includes(local.status)) {
    await cleanupInputVideo(db, userId, local);
    let url: string | null = null;
    if (local.output_storage_path) {
      const signed = await db.storage.from(BUCKET).createSignedUrl(String(local.output_storage_path), 3600);
      if (!signed.error) url = signed.data?.signedUrl || null;
    }
    const refundLedger = await db.from("armex_credit_transactions")
      .select("id")
      .eq("idempotency_key", "zharf_video_refund:" + String(local.id))
      .eq("transaction_type", "refund")
      .gt("amount", 0)
      .maybeSingle();
    const terminalParams = record(local.parameters) || {};
    const providerErrorMessage = typeof terminalParams._lokal_provider_error_message === "string"
      ? terminalParams._lokal_provider_error_message.slice(0, 240) : null;
    return json({ success: true, job: {
      id: local.id, status: local.status, video_url: url, final_cost_toman: local.final_cost_toman,
      progress_stage: record(local.parameters)?._lokal_progress_stage || "completed", progress_percent: 100,
      error_code: local.error_code, error_message: providerErrorMessage, reserved_toman: local.reserved_toman,
      provider_estimated_cost_toman: local.provider_estimated_cost_zharf === null ? null : ceilDecimalProduct(local.provider_estimated_cost_zharf, 1000),
      provider_max_cost_toman: local.provider_max_cost_zharf === null ? null : ceilDecimalProduct(local.provider_max_cost_zharf, 1000),
      // A terminal status is not proof of a refund; only a committed positive refund ledger row is.
      refunded: !refundLedger.error && Boolean(refundLedger.data?.id),
    } }, 200, cors);
  }
  if (!local.provider_job_id) {
    const manualMessage = needsManualReview
      ? "بیش از ۱۵ دقیقه گذشته و شناسه پردازش از ژرف تأیید نشده است؛ رزرو محفوظ است و این Job نیازمند بررسی دستی است. درخواست تازه‌ای ارسال نکن."
      : "شناسه پردازش هنوز از ژرف تأیید نشده؛ درخواست جدید ارسال نکن.";
    return json({ success: true, job: {
      id: local.id, status: local.status, error_code: local.error_code,
      provider_job_confirmed: false, elapsed_seconds: elapsedSeconds,
      needs_manual_review: needsManualReview,
      reserved_toman: local.reserved_toman, message: manualMessage,
    } }, 200, cors);
  }
  try {
    // If Zharf's returned estimate/ceiling exceeded the amount the user accepted,
    // keep requesting cancellation until the provider reports a terminal state.
    // Never increase the wallet reservation silently after provider submission.
    if (local.error_code === "provider_cost_exceeds_accepted_quote") {
      await providerRequest(apiKey, "/video/generations/" + encodeURIComponent(String(local.provider_job_id)), {
        method: "DELETE", signal: AbortSignal.timeout(15000),
      }).catch(() => null);
    }
    const response = await providerRequest(apiKey, "/video/generations/" + encodeURIComponent(String(local.provider_job_id)), { method: "GET", signal: AbortSignal.timeout(15000) });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 408 || response.status === 429 || response.status >= 500) {
        return transientStatusResponse(local, cors, "پاسخ موقت سرویس‌دهنده دریافت نشد؛ پیگیری همان Job ادامه دارد و رزرو اعتبار حفظ شده است.");
      }
      return fail("وضعیت درخواست از سامانه دریافت نشد.", 502, cors);
    }
    const provider = providerData(payload);
    if (!provider) {
      return transientStatusResponse(local, cors, "پاسخ وضعیت سرویس‌دهنده موقتاً قابل‌خواندن نیست؛ پیگیری همان Job ادامه دارد.");
    }
    const status = statusValue(provider.status);
    if (status === "succeeded") {
      const stored = await storeCompletedVideo(db, userId, local, provider);
      await cleanupInputVideo(db, userId, local);
      const { data: updated } = await db.from("armex_zharf_video_jobs").select("id,status,final_cost_toman,output_storage_path,error_code").eq("id", jobId).eq("user_id", userId).maybeSingle();
      let url: string | null = null;
      if (updated?.output_storage_path) {
        const signed = await db.storage.from(BUCKET).createSignedUrl(String(updated.output_storage_path), 3600);
        if (!signed.error) url = signed.data?.signedUrl || null;
      }
      return json({ success: true, job: {
        id: jobId, status: updated?.status || "completed", video_url: url,
        final_cost_toman: updated?.final_cost_toman, error_code: updated?.error_code,
        reserved_toman: local.reserved_toman,
        provider_estimated_cost_toman: local.provider_estimated_cost_zharf === null ? null : ceilDecimalProduct(local.provider_estimated_cost_zharf, 1000),
        provider_max_cost_toman: local.provider_max_cost_zharf === null ? null : ceilDecimalProduct(local.provider_max_cost_zharf, 1000),
      } }, 200, cors);
    }
    if (terminalStatus(status) && status !== "succeeded") {
      const terminal = status === "cancelled" ? "canceled" : status;
      const details = providerErrorDetails(provider);
      const terminalParams = { ...(record(local.parameters) || {}) };
      if (details.message) terminalParams._lokal_provider_error_message = details.message;
      if (details.code) terminalParams._lokal_provider_error_code = details.code;
      if (details.message || details.code) {
        const { error: diagnosticError } = await db.from("armex_zharf_video_jobs")
          .update({ parameters: terminalParams, updated_at: new Date().toISOString() })
          .eq("id", jobId).eq("user_id", userId);
        if (diagnosticError) console.warn("Zharf provider failure details could not be saved", { jobId, code: diagnosticError.code || "unknown" });
      }
      const terminalCode = local.error_code === "provider_cost_exceeds_accepted_quote"
        ? local.error_code : details.code ? "provider_" + details.code : terminal;
      await refundJob(db, jobId, terminal as "failed" | "canceled" | "expired", terminalCode);
      await cleanupInputVideo(db, userId, local);
      return json({ success: true, job: {
        id: jobId, status: terminal, refunded: true, error_code: terminalCode,
        error_message: details.message || null,
        reserved_toman: local.reserved_toman,
        provider_estimated_cost_toman: local.provider_estimated_cost_zharf === null ? null : ceilDecimalProduct(local.provider_estimated_cost_zharf, 1000),
        provider_max_cost_toman: local.provider_max_cost_zharf === null ? null : ceilDecimalProduct(local.provider_max_cost_zharf, 1000),
      } }, 200, cors);
    }
    await db.from("armex_zharf_video_jobs").update({ status: "processing", updated_at: new Date().toISOString() }).eq("id", jobId).eq("user_id", userId);
    return json({ success: true, job: {
      id: jobId, status: "processing",
      progress_stage: record(local.parameters)?._lokal_progress_stage || "provider_processing",
      progress_percent: Number.isFinite(Number(record(local.parameters)?._lokal_progress_percent)) ? Number(record(local.parameters)?._lokal_progress_percent) : null,
      error_code: local.error_code, reserved_toman: local.reserved_toman,
      provider_estimated_cost_toman: local.provider_estimated_cost_zharf === null ? null : ceilDecimalProduct(local.provider_estimated_cost_zharf, 1000),
      provider_max_cost_toman: local.provider_max_cost_zharf === null ? null : ceilDecimalProduct(local.provider_max_cost_zharf, 1000),
    } }, 200, cors);
  } catch (error) {
    console.warn("Zharf video status processing deferred", { jobId, code: error instanceof Error ? error.message : "unknown" });
    // The background worker owns retrieval and settlement. A temporary status,
    // storage, or settlement error must not turn a still-running paid Job into
    // a terminal UI error; the browser will retry this same Job.
    return transientStatusResponse(local, cors, "بررسی یا ذخیرهٔ خروجی موقتاً با خطا روبه‌رو شد؛ پیگیری همان Job ادامه دارد و رزرو اعتبار حفظ شده است.");
  }
}

export async function handleZharfVideoApi(
  db: SupabaseClient, userId: string, action: string,
  body: Record<string, unknown> | null, jobId: string, cors: HeadersInit,
): Promise<Response> {
  if (action === "zharf_video_quote") return body ? await quote(body, cors) : fail("مشخصات قیمت معتبر نیست.", 400, cors);
  if (action === "zharf_video_upload") return await createVideoUpload(db, userId, body, cors);
  if (action === "zharf_video_delete_upload") return await deleteVideoUpload(db, userId, body, cors);

  if (action === "zharf_video_recent") {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: rows, error } = await db.from("armex_zharf_video_jobs")
      .select("id,request_id,provider_job_id,model,prompt,status,created_at,parameters,error_code,reserved_toman,provider_cost_zharf,final_cost_toman,output_storage_path,output_mime_type")
      .eq("user_id", userId)
      .gte("created_at", since)
      .in("status", ["submitting", "submission_unknown", "processing", "completed", "billing_review", "failed", "canceled", "expired"])
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return fail("بازیابی نتیجهٔ قبلی سامانه ممکن نشد.", 503, cors);
    const jobs = (rows || []).filter((row: Record<string, unknown>) => {
      const kind = modelType(String(row.model || ""));
      return kind === "t2v" || kind === "v2v" || kind === "i2v";
    })
      // Return the full bounded recent window: failed/ambiguous attempts must not evict older completed outputs.
      .slice(0, 50)
      .map((row: Record<string, unknown>) => {
        const params = record(row.parameters) || {};
        return {
          id: row.id, request_id: row.request_id, provider_job_confirmed: Boolean(row.provider_job_id), model: row.model, prompt: row.prompt, status: row.status, created_at: row.created_at,
          error_code: row.error_code || null,
          error_message: typeof params._lokal_provider_error_message === "string" ? params._lokal_provider_error_message.slice(0, 240) : null,
          reserved_toman: Number(row.reserved_toman || 0),
          provider_cost_zharf: row.provider_cost_zharf ?? null, final_cost_toman: row.final_cost_toman ?? null,
          progress_stage: params._lokal_progress_stage || null,
          duration_seconds: Number.isFinite(Number(params.duration_seconds)) ? Number(params.duration_seconds) : null,
          aspect_ratio: typeof params.aspect_ratio === "string" ? params.aspect_ratio : null,
          resolution: typeof params.resolution === "string" ? params.resolution : null,
          output_storage_path: typeof row.output_storage_path === "string" ? row.output_storage_path : null,
        };
      });
    const jobsWithVideo = await Promise.all(jobs.map(async (job: Record<string, unknown>) => {
      if (!["completed", "billing_review"].includes(String(job.status)) || typeof job.output_storage_path !== "string") {
        return { ...job, video_url: null };
      }
      const signed = await db.storage.from(BUCKET).createSignedUrl(job.output_storage_path, 3600);
      return { ...job, video_url: signed.error ? null : signed.data?.signedUrl || null };
    }));
    const refundKeys = jobsWithVideo.map((job: Record<string, unknown>) => "zharf_video_refund:" + String(job.id));
    const { data: refundRows, error: refundError } = refundKeys.length
      ? await db.from("armex_credit_transactions").select("idempotency_key").in("idempotency_key", refundKeys)
      : { data: [], error: null };
    const refunded = new Set((refundRows || []).map((row: Record<string, unknown>) => String(row.idempotency_key || "")));
    const jobsWithRefund = jobsWithVideo.map((job: Record<string, unknown>) => ({
      ...job,
      refund_confirmed: refundError ? null : refunded.has("zharf_video_refund:" + String(job.id)),
    }));
    return json({ success: true, jobs: jobsWithRefund }, 200, cors);
  }

  if (action === "zharf_video_active") {
    const { data: jobs, error } = await db.from("armex_zharf_video_jobs")
      .select("id,model,status,error_code,created_at")
      .eq("user_id", userId)
      .in("status", ["submitting", "submission_unknown", "processing"])
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return fail("بازیابی درخواست‌های فعال سامانه ممکن نشد.", 503, cors);
    return json({ success: true, jobs: jobs || [] }, 200, cors);
  }

  const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
  if (!apiKey) {
    if (action === "create_zharf_video" && body) await removeInputVideo(db, userId, body.input_video_path);
    return fail("کلید امن سامانه در سرور تنظیم نشده است.", 503, cors);
  }

  if (action === "zharf_video_status") return await statusForUser(db, userId, jobId, apiKey, cors);

  if (action === "zharf_video_cancel") {
    if (!validUuid(body?.job_id)) return fail("شناسهٔ درخواست معتبر نیست.", 400, cors);
    const { data: local, error } = await db.from("armex_zharf_video_jobs").select("id,provider_job_id,status,parameters").eq("id", body.job_id).eq("user_id", userId).maybeSingle();
    if (error || !local) return fail("درخواست پیدا نشد.", 404, cors);
    if (!local.provider_job_id || !["processing", "submission_unknown"].includes(local.status)) return fail("این درخواست دیگر قابل لغو نیست.", 409, cors);
    try {
      const response = await providerRequest(apiKey, "/video/generations/" + encodeURIComponent(String(local.provider_job_id)), { method: "DELETE", signal: AbortSignal.timeout(15000) });
      if (!response.ok) return fail("سامانه درخواست لغو را تأیید نکرد.", 502, cors);
      await refundJob(db, String(local.id), "canceled", "user_canceled");
      await cleanupInputVideo(db, userId, local);
      return json({ success: true, job: { id: local.id, status: "canceled", refunded: true } }, 200, cors);
    } catch { return fail("لغو درخواست تأیید نشد؛ وضعیت و رزرو اعتبار حفظ شده است.", 503, cors); }
  }

  if (action !== "create_zharf_video" || !body) return fail("عملیات ویدئوی سامانه نامعتبر است.", 400, cors);
  const requestId = validUuid(body.request_id) ? body.request_id : "";
  const model = typeof body.model === "string" ? body.model : "";
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const providerPrompt = ["flux-video-edit", "gemini-omni-flash-1-1-video-edit", "grok-imagine-video-edit"].includes(model)
    ? buildV2VProviderPrompt(model, prompt) : prompt;
  const duration = Number(body.duration_seconds);
  const aspectRatio = typeof body.aspect_ratio === "string" ? body.aspect_ratio : "";
  const resolution = typeof body.resolution === "string" ? body.resolution : "";
  const attachmentId = validUuid(body.attachment_id) ? body.attachment_id : "";
  const inputVideoPath = typeof body.input_video_path === "string" ? body.input_video_path : "";
  const isI2V = modelType(model) === "i2v";
  const isV2V = modelType(model) === "v2v";
  const isT2V = modelType(model) === "t2v";
  const audio = body.audio !== false;
  if (!requestId || !ALLOWED_MODELS.has(model) || !prompt || prompt.length > MAX_PROMPT_CHARS ||
      !Number.isInteger(duration) || duration <= 0) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    return fail("مشخصات ساخت ویدئو معتبر نیست.", 400, cors);
  }
  if (isV2V ? (!validInputVideoPath(userId, inputVideoPath) || Boolean(attachmentId))
      : (isI2V !== Boolean(attachmentId) || Boolean(inputVideoPath))) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    return fail(isV2V ? "برای V2V باید فایل ویدئوی MP4 امن انتخاب شود." : "برای I2V باید تصویر مرجع امن انتخاب شود.", 400, cors);
  }
  let imageUrl = "";
  let videoUrl = "";
  if (isI2V) {
    const { data: attachment, error: attachmentError } = await db.from("armex_chat_attachments")
      .select("id,storage_path,mime_type,status,size_bytes")
      .eq("id", attachmentId).eq("user_id", userId).eq("status", "ready").maybeSingle();
    if (attachmentError || !attachment || !["image/jpeg","image/png","image/webp"].includes(String(attachment.mime_type)) ||
        !String(attachment.storage_path || "").startsWith(userId + "/")) {
      return fail("تصویر مرجع امن پیدا نشد یا آماده نیست.", 404, cors);
    }
    const signed = await db.storage.from("lokal-chat-media").createSignedUrl(String(attachment.storage_path), 1800);
    if (signed.error || !signed.data?.signedUrl) return fail("دریافت پیوند موقت امن تصویر ناموفق بود.", 503, cors);
    imageUrl = signed.data.signedUrl;
  }
  if (isV2V) {
    const signed = await db.storage.from(BUCKET).createSignedUrl(inputVideoPath, 3600);
    if (signed.error || !signed.data?.signedUrl) {
      await removeInputVideo(db, userId, inputVideoPath);
      return fail("ویدئوی ورودی در فضای خصوصی LOKAL پیدا نشد یا آماده نیست.", 404, cors);
    }
    videoUrl = signed.data.signedUrl;
  }

  let modelRow: Record<string, unknown>;
  let providerCost: number;
  try {
    const live = await catalog();
    const found = findAvailableVideoModel(live, model);
    const params = record(found.params) || {};
    const operations = Array.isArray(found.operations) ? found.operations.map(String) : [];
    if (isV2V && !operations.includes("video-to-video")) return fail("مدل انتخاب‌شده قابلیت V2V را در کاتالوگ زنده ندارد.", 409, cors);
    const selection = validateVideoSelection(found, {
      duration_seconds: duration, aspect_ratio: aspectRatio, resolution, audio,
      require_audio: isV2V && Object.prototype.hasOwnProperty.call(params, "audio"),
    });
    if (!selection.ok) {
      const message = selection.code === "DURATION_UNSUPPORTED"
        ? "مدت انتخاب‌شده برای این مدل پشتیبانی نمی‌شود."
        : selection.code === "PARAMETER_SCHEMA_INCOMPLETE"
          ? "تعریف پارامترهای این مدل در کاتالوگ کامل نیست؛ درخواست متوقف شد."
          : "نسبت تصویر، وضوح یا صدای انتخاب‌شده برای این مدل معتبر نیست.";
      return fail(message, selection.code === "DURATION_UNSUPPORTED" ? 400 : 503, cors);
    }
    const price = providerCostForModel(model, record(found.pricing) || {}, duration, resolution);
    if (price === null || !Number.isSafeInteger(price)) return fail("تعرفهٔ این ترکیب در کاتالوگ سامانه مشخص نیست.", 503, cors);
    providerCost = price;
    modelRow = found;
  } catch (error) {
    console.warn("Zharf video live catalog preflight unavailable", {
      model, mode: isV2V ? "v2v" : isI2V ? "i2v" : "t2v",
      code: error instanceof Error ? error.message.slice(0, 100) : "unknown",
    });
    return fail("کاتالوگ زندهٔ سامانه در دسترس نیست؛ درخواست پولی ارسال نشد.", 503, cors);
  }

  // T2V must not call the provider collection endpoint: Zharf has returned 404 for
  // GET /video/generations, and there is no documented list/lookup API to recover an ID.
  // Keep the existing read-only reconciliation behavior for the other model families only.
  if (!isT2V) await reconcileUnknownSubmissions(db, userId, apiKey);

  // Guard rapid repeats, then require an explicit user confirmation in the studio
  // before starting a new paid request while an older provider-ID-less job remains unknown.
  const submissionLockSince = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: unresolvedSubmission, error: unresolvedLookupError } = await db.from("armex_zharf_video_jobs")
    .select("id,status,error_code,created_at")
    .eq("user_id", userId)
    .in("status", ["submitting", "submission_unknown"])
    .is("provider_job_id", null)
    .gte("created_at", submissionLockSince)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (unresolvedLookupError) return fail("بررسی درخواست مبهم قبلی ممکن نشد؛ برای جلوگیری از رزرو تکراری فعلاً درخواست جدید ارسال نشد.", 503, cors);
  if (unresolvedSubmission) {
    return json({
      success: false, error_code: "zharf_reconciliation_required",
      job: { id: unresolvedSubmission.id, status: unresolvedSubmission.status, error_code: unresolvedSubmission.error_code },
      error: "درخواست قبلی هنوز از طرف ژرف تعیین تکلیف نشده است؛ تا ۱۵ دقیقه درخواست جدید ارسال نمی‌شود. پس از آن فقط با تأیید صریح کاربر می‌توان درخواست دیگری ساخت.",
    }, 409, cors);
  }

  // The client must submit the exact final price it displayed and the user accepted.
  // If the live catalog changed since that display, stop before balance checks, reservation, or provider POST.
  const acceptedPriceToman = Number(body.accepted_price_toman);
  const currentPriceToman = providerCost + MARKUP_TOMAN;
  if (!Number.isSafeInteger(acceptedPriceToman) || acceptedPriceToman !== currentPriceToman) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    return json({
      success: false,
      error_code: "zharf_quote_changed",
      current_price_toman: currentPriceToman,
      error: "قیمت این ترکیب از زمان نمایش تغییر کرده است. هیچ اعتباری رزرو نشده؛ تعرفهٔ تازه را بررسی و دوباره تأیید کن.",
    }, 409, cors);
  }

  // Preflight the exact Zharf key's spendable balance before reserving customer credits.
  // This prevents a known provider-balance/key-limit refusal from becoming a paid-looking failed job.
  let balancePayload: unknown = null;
  try {
    const balanceResponse = await providerRequest(apiKey, "/balance", {
      method: "GET", signal: AbortSignal.timeout(10000),
    });
    if (!balanceResponse.ok) {
      if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
      console.warn("Zharf provider balance preflight unavailable", { status: balanceResponse.status });
      return fail("اعتبار قابل‌مصرف کلید ژرف قابل بررسی نیست؛ برای جلوگیری از رزرو بی‌نتیجه، درخواست ارسال نشد.", 503, cors);
    }
    balancePayload = await balanceResponse.json().catch(() => null);
  } catch (error) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    console.warn("Zharf provider balance preflight failed", { code: error instanceof Error ? error.name : "unknown" });
    return fail("ارتباط با بخش بررسی اعتبار ژرف برقرار نشد؛ هیچ اعتباری از کیف پول تو رزرو نشد.", 503, cors);
  }
  const availableZharf = record(balancePayload)?.available;
  const providerBalanceSufficient = providerBalanceCoversToman(availableZharf, providerCost);
  if (providerBalanceSufficient === null) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    console.warn("Zharf provider balance response invalid", { availableFieldPresent: availableZharf !== undefined && availableZharf !== null });
    return fail("موجودی قابل‌مصرف کلید ژرف با پاسخ معتبر تأیید نشد؛ درخواست ارسال نشد و کیف پول LOKAL دست‌نخورده ماند.", 503, cors);
  }
  if (!providerBalanceSufficient) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    return json({
      success: false, error_code: "zharf_provider_balance_insufficient",
      error: "اعتبار قابل‌مصرف حساب یا سقف خرج کلید ژرف برای این مدل کافی نیست؛ درخواست به ژرف ارسال نشد و از کیف پول LOKAL مبلغی رزرو نشد. ابتدا حساب تأمین‌کننده را شارژ یا سقف کلید را اصلاح کن.",
    }, 503, cors);
  }

  let reserveToman = providerCost + MARKUP_TOMAN;
  const modelSupportsAudio = Object.prototype.hasOwnProperty.call(record(modelRow.params) || {}, "audio");
  const parameters = {
    duration_seconds: duration,
    ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
    ...(resolution ? { resolution } : {}),
    ...(isI2V ? { attachment_id: attachmentId } : {}),
    ...(isV2V ? { input_video_path: inputVideoPath, ...(modelSupportsAudio ? { audio } : {}) } : {}),
  };
  const { data: reserved, error: reserveError } = await db.rpc("armex_reserve_zharf_video_job", {
    p_user_id: userId, p_request_id: requestId, p_model: model, p_prompt: prompt,
    p_parameters: parameters, p_duration_seconds: duration, p_aspect_ratio: isV2V ? "adaptive" : aspectRatio || "provider_default",
    p_resolution: resolution, p_reserved_toman: reserveToman,
  });
  if (reserveError || !reserved?.success) {
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    if (reserved?.code === "insufficient_credits") return fail("موجودی شارژشدهٔ قابل‌استفاده برای ویدئو کافی نیست. اعتبار هدیهٔ تصویر برای ویدئو قابل‌مصرف نیست؛ مبلغ رزرو این درخواست " + reserveToman.toLocaleString("fa-IR") + " تومان است.", 402, cors);
    return fail("رزرو امن اعتبار انجام نشد؛ هیچ درخواست پولی به سامانه ارسال نشد.", 409, cors);
  }
  if (reserved.duplicate === true) {
    return json({ success: true, duplicate: true, job: { id: reserved.job_id, status: reserved.status }, message: "این شناسهٔ درخواست قبلاً ثبت شده؛ درخواست تکراری به سامانه ارسال نشد." }, 200, cors);
  }
  const localJobId = String(reserved.job_id || "");
  const { data: marked, error: markError } = await db.rpc("armex_mark_zharf_video_submission", {
    p_job_id: localJobId, p_status: "submitting", p_error_code: null,
  });
  if (markError || marked !== true) {
    await refundJob(db, localJobId, "failed", "submission_start_not_confirmed");
    if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
    return fail("شروع ارسال تأیید نشد؛ مبلغ رزروشده به کیف پول برگشت.", 503, cors);
  }

  try {
    const response = await providerRequest(apiKey, "/video/generations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": localJobId },
      body: JSON.stringify(isV2V
        ? { model, prompt: providerPrompt, video_url: videoUrl, ...providerResolutionPayload(model, resolution, "v2v"), ...(modelSupportsAudio ? { audio } : {}) }
        : {
          model, prompt, duration_seconds: duration,
          ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
          // The shared model request contract preserves fixed-resolution provider behavior.
          ...providerResolutionPayload(model, resolution, isT2V ? "t2v" : "i2v"),
          ...(isI2V ? { image_url: imageUrl } : {}),
        }),
      signal: AbortSignal.timeout(30000),
    });
    const payload = await response.json().catch(() => null);
    const provider = providerData(payload);
    if (!response.ok) {
      const providerError = providerErrorDetails(payload);
      console.warn("Zharf provider submission response", {
        ...providerSubmissionDiagnostics(response, payload, localJobId),
        outcome: "http_rejected", providerCode: providerError.code || "not_provided",
        providerMessage: providerError.message || "not_provided", model,
      });
      // HTTP 409 can mean an idempotent request is still being accepted; never refund it as a definitive rejection.
      // A structured Zharf internal_error response without a provider job ID is a
      // definitive submission rejection (unlike a network timeout or malformed 2xx).
      // Refund this explicit rejection; keep other 5xx outcomes reserved for reconciliation.
      const definitiveInternalRejection = response.status === 500 &&
        String(providerError.code || "").toLowerCase() === "internal_error" && !safeJobId(provider?.id);
      if ((response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409 && response.status !== 429) ||
          definitiveInternalRejection) {
        const errorCode = "provider_rejected_" + response.status + (providerError.code ? "_" + providerError.code : "");
        if (providerError.code || providerError.message) {
          const diagnosticParams = {
            ...parameters,
            ...(providerError.code ? { _lokal_provider_error_code: providerError.code } : {}),
            ...(providerError.message ? { _lokal_provider_error_message: providerError.message } : {}),
          };
          const { error: diagnosticSaveError } = await db.from("armex_zharf_video_jobs")
            .update({ parameters: diagnosticParams, updated_at: new Date().toISOString() })
            .eq("id", localJobId).eq("user_id", userId);
          if (diagnosticSaveError) console.warn("Zharf submission rejection diagnostics could not be saved", {
            localJobId, code: diagnosticSaveError.code || "unknown",
          });
        }
        await refundJob(db, localJobId, "failed", providerError.code ? "provider_" + providerError.code : errorCode);
        if (isV2V) await removeInputVideo(db, userId, inputVideoPath);
        const paidOnly = response.status === 403 && /paid[_ -]?only/i.test(providerError.code + " " + providerError.message);
        const providerCreditCode = String(providerError.code || "").toLowerCase();
        const message = response.status === 402
          ? providerCreditCode === "key_spend_limit"
            ? "سقف خرج کلید API ژرف کافی نیست؛ سقف کلید را افزایش بده. مبلغ رزروشده آزاد شد."
            : "اعتبار قابل‌مصرف حساب ژرف کافی نیست؛ حساب تأمین‌کننده باید شارژ شود. مبلغ رزروشده آزاد شد."
          : paidOnly
            ? "سامانه اعلام کرده این مدل فقط برای حساب‌های دارای پرداخت فعال است؛ حساب سامانه باید واجد شرایط تولید ویدئو باشد. مبلغ رزروشده آزاد شد."
            : "سامانه درخواست را رد کرد (HTTP " + response.status + (providerError.code ? " · " + providerError.code : "") + "). مبلغ رزروشده آزاد شد." + (providerError.message ? " جزئیات: " + providerError.message : "");
        if (response.status === 402) {
          // Zharf may include its rejected request ceiling in the structured message.
          // Preserve it as a provider ceiling (never as an estimate or final charge).
          const ceilingMatch = providerError.message.match(/up to\s+([0-9]+(?:\.[0-9]+)?)\s+ZHARF/i);
          const providerMaxCostZharf = ceilingMatch ? ceilingMatch[1] : null;
          const providerMaxCostToman = providerMaxCostZharf === null ? null : ceilDecimalProduct(providerMaxCostZharf, 1000);
          return json({
            success: false, error: message, provider_code: providerError.code || null,
            provider_max_cost_zharf: providerMaxCostZharf,
            provider_max_cost_toman: providerMaxCostToman,
          }, 502, cors);
        }
        return fail(message, 502, cors);
      }
      await markSubmissionUnknown(db, localJobId, "provider_http_" + response.status);
      return json({ success: false, error_code: "provider_submission_unknown",
        job: { id: localJobId, status: "submission_unknown" }, reserved_toman: reserveToman,
        error: "پاسخ قطعی از سامانه دریافت نشد؛ رزرو حفظ شد تا از هزینهٔ تکراری جلوگیری شود. درخواست را دوباره ارسال نکن.",
      }, 503, cors);
    }
    const providerId = safeJobId(provider?.id);
    if (!providerId) {
      await markSubmissionUnknown(db, localJobId, "provider_response_unverified");
      console.warn("Zharf provider submission response", {
        ...providerSubmissionDiagnostics(response, payload, localJobId),
        outcome: "accepted_without_valid_provider_id", model,
      });
      return json({ success: false, error_code: "provider_response_unverified",
        job: { id: localJobId, status: "submission_unknown" }, reserved_toman: reserveToman,
        error: "سامانه درخواست را ثبت کرده اما شناسهٔ پیگیری برنگردانده است؛ رزرو حفظ شده و درخواست را دوباره ارسال نکن.",
      }, 503, cors);
    }
    // Persist the provider ID immediately. Cost metadata is validated separately:
    // an incomplete quote must never make an accepted provider job untrackable.
    const { data: attached, error: attachError } = await db.rpc("armex_attach_zharf_video_provider_id", {
      p_job_id: localJobId, p_provider_job_id: providerId,
    });
    let attachConfirmed = !attachError && attached === true;
    if (!attachConfirmed && isT2V) {
      // Reconcile an already-committed RPC result before attempting the guarded fallback.
      const existing = await db.from("armex_zharf_video_jobs")
        .select("provider_job_id").eq("id", localJobId).maybeSingle();
      attachConfirmed = existing.data?.provider_job_id === providerId;
      if (!attachConfirmed && String((attachError as { code?: string } | null)?.code || "") !== "23505") {
        // The service-role client may still persist the ID if the RPC path failed
        // transiently; keep the same state and NULL-ID guards as the RPC.
        const fallback = await db.from("armex_zharf_video_jobs")
          .update({
            provider_job_id: providerId,
            status: "submission_unknown",
            error_code: "provider_cost_unverified",
            updated_at: new Date().toISOString(),
          })
          .eq("id", localJobId)
          .in("status", ["submitting", "submission_unknown"])
          .is("provider_job_id", null)
          .select("id")
          .maybeSingle();
        attachConfirmed = !fallback.error && Boolean(fallback.data?.id);
        if (fallback.error) {
          console.warn("Zharf T2V provider ID fallback failed", {
            localJobId, code: String((fallback.error as { code?: string }).code || "unknown"),
          });
        }
      }
    }
    if (!attachConfirmed) {
      const duplicateProviderId = Boolean(attachError && (
        String((attachError as { code?: string }).code || "") === "23505" ||
        /armex_zharf_video_jobs_provider_job_id_key|duplicate key/i.test(String(attachError.message || ""))
      ));
      await markSubmissionUnknown(db, localJobId, duplicateProviderId ? "provider_job_id_conflict" : "provider_job_persistence_failed");
      console.error("Zharf provider ID persistence failed", {
        ...providerSubmissionDiagnostics(response, payload, localJobId, providerId),
        outcome: duplicateProviderId ? "provider_id_collision" : "database_persistence_failed",
        duplicateProviderId,
        attachErrorCode: String((attachError as { code?: string } | null)?.code || "no_error_false_result"),
        attachErrorMessage: String((attachError as { message?: string } | null)?.message || "RPC returned false")
          .replace(/[\\r\\n\\t]+/g, " ").slice(0, 180),
      });
      return json({ success: false, error_code: duplicateProviderId ? "provider_job_id_conflict" : "provider_job_persistence_failed",
        job: { id: localJobId, status: "submission_unknown" }, reserved_toman: reserveToman,
        error: "سامانه درخواست را ثبت کرده اما ذخیرهٔ شناسهٔ پیگیری تأیید نشد؛ رزرو حفظ شده و درخواست را دوباره نفرست.",
      }, 503, cors);
    }
    const estimated = Number(provider?.estimated_cost_zharf);
    const maximum = Number(provider?.max_cost_zharf);
    if (!Number.isFinite(estimated) || estimated < 0 || !Number.isFinite(maximum) || maximum < estimated) {
      await db.rpc("armex_mark_zharf_video_submission", { p_job_id: localJobId, p_status: "submission_unknown", p_error_code: "provider_cost_unverified" });
      return json({ success: true, error_code: "provider_cost_unverified",
        job: { id: localJobId, status: "submission_unknown" }, reserved_toman: reserveToman,
        message: "شناسهٔ درخواست ذخیره شد و وضعیت سامانه پیگیری می‌شود؛ اطلاعات هزینه هنوز کامل نیست و رزرو اولیه حفظ شده است.",
      }, 202, cors);
    }
    const { data: saved, error: saveError } = await db.rpc("armex_set_zharf_video_provider_job", {
      p_job_id: localJobId, p_provider_job_id: providerId,
      p_estimated_cost_zharf: estimated, p_max_cost_zharf: maximum,
    });
    if (saveError || saved !== true) {
      const duplicateProviderId = Boolean(saveError && (
        String((saveError as { code?: string }).code || "") === "23505" ||
        /armex_zharf_video_jobs_provider_job_id_key|duplicate key/i.test(String(saveError.message || ""))
      ));
      if (duplicateProviderId) {
        const { data: markedConflict, error: markConflictError } = await db.rpc("armex_mark_zharf_video_submission", {
          p_job_id: localJobId, p_status: "submission_unknown", p_error_code: "provider_job_id_conflict",
        });
        let fallbackMarkError: unknown = null;
        if (markConflictError || markedConflict !== true) {
          const fallback = await db.from("armex_zharf_video_jobs")
            .update({ status: "submission_unknown", error_code: "provider_job_id_conflict", updated_at: new Date().toISOString() })
            .eq("id", localJobId).eq("user_id", userId).eq("status", "submitting");
          fallbackMarkError = fallback.error;
        }
        console.error("Zharf provider job ID collision", {
          ...providerSubmissionDiagnostics(response, payload, localJobId, providerId),
          outcome: "provider_id_collision_during_quote_persistence",
          markConflictError: Boolean(markConflictError), fallbackMarkError: Boolean(fallbackMarkError),
        });
        return json({
          success: false, error_code: "provider_job_id_conflict",
          job: { id: localJobId, status: "submission_unknown" },
          reserved_toman: reserveToman,
          error: "سامانه شناسه‌ای را برگرداند که قبلاً به درخواست دیگری متصل است. رزرو این درخواست حفظ شده؛ هیچ بازپرداخت یا درخواست مجددی انجام نشده و بررسی دستی لازم است.",
        }, 503, cors);
      }
      await db.rpc("armex_mark_zharf_video_submission", { p_job_id: localJobId, p_status: "submission_unknown", p_error_code: "provider_job_persistence_failed" });
      return json({
        success: false, error_code: "provider_job_persistence_failed",
        job: { id: localJobId, status: "submission_unknown" }, reserved_toman: reserveToman,
        error: "سامانه درخواست را ثبت کرده اما ذخیرهٔ شناسهٔ محلی تأیید نشد؛ رزرو حفظ شده و درخواست را دوباره نفرست.",
      }, 503, cors);
    }
    const estimatedProviderCostToman = ceilDecimalProduct(estimated, 1000);
    const maximumProviderCostToman = ceilDecimalProduct(maximum, 1000);
    if (estimatedProviderCostToman === null || maximumProviderCostToman === null) {
      await db.rpc("armex_mark_zharf_video_submission", { p_job_id: localJobId, p_status: "submission_unknown", p_error_code: "provider_cost_unverified" });
      return json({ success: false, error_code: "provider_cost_unverified",
        job: { id: localJobId, status: "submission_unknown" }, reserved_toman: reserveToman,
        error: "هزینهٔ اعلام‌شده از سامانه معتبر نیست؛ رزرو اولیه حفظ شد و درخواست دوباره ارسال نکن.",
      }, 503, cors);
    }
    const acceptedProviderCostToman = reserveToman - MARKUP_TOMAN;
    // On the minimum 5-second LongCat T2V request, max_cost_zharf is the
    // provider's upper ceiling, not the charge for the selected duration.
    // The returned estimate matches the wallet debit; compare that estimate only.
    // Keep ceiling protection for all other model/duration combinations.
    // The catalog estimate is the accepted quote basis. max_cost_zharf is a
    // provider-side ceiling, not the expected charge; comparing that broad ceiling
    // with the accepted quote can cancel valid V2V jobs even when the estimate fits.
    // The final provider cost is reconciled during settlement with the existing
    // wallet/billing-review safeguards.
    const exceedsAcceptedQuote = estimatedProviderCostToman > acceptedProviderCostToman;
    if (exceedsAcceptedQuote) {
      await db.rpc("armex_mark_zharf_video_submission", {
        p_job_id: localJobId, p_status: "submission_unknown", p_error_code: "provider_cost_exceeds_accepted_quote",
      });
      // Cancellation is only a request here. Keep the original reservation until
      // the status endpoint confirms a terminal provider state and refundJob runs.
      await providerRequest(apiKey, "/video/generations/" + encodeURIComponent(providerId), {
        method: "DELETE", signal: AbortSignal.timeout(15000),
      }).catch(() => null);
      return json({
        success: true,
        job: { id: localJobId, status: "submission_unknown", error_code: "provider_cost_exceeds_accepted_quote" },
        reserved_toman: reserveToman,
        provider_estimated_cost_toman: estimatedProviderCostToman,
        provider_max_cost_toman: maximumProviderCostToman,
        message: "هزینهٔ تخمینی یا سقف هزینهٔ سامانه از مبلغ تأییدشده بیشتر است؛ افزایش رزرو انجام نشد و لغو درخواست در حال پیگیری است.",
      }, 202, cors);
    }
    return json({
      success: true, job: { id: localJobId, status: "processing" }, reserved_toman: reserveToman,
      provider_estimated_cost_toman: estimatedProviderCostToman,
      provider_max_cost_toman: maximumProviderCostToman,
      message: "درخواست با همان مبلغ تأییدشده ثبت شد؛ وضعیت و فایل خروجی به‌صورت امن پیگیری می‌شود.",
    }, 202, cors);
  } catch (error) {
    console.error("Zharf submission outcome unknown", {
      localJobId, idempotencyKey: localJobId,
      errorName: error instanceof Error ? error.name : "unknown",
      outcome: "transport_or_post_response_processing_unknown",
    });
    await markSubmissionUnknown(db, localJobId, "submission_transport_unknown");
    return json({ success: false, error_code: "submission_transport_unknown",
      job: { id: localJobId, status: "submission_unknown" },
      error: "پاسخ ثبت درخواست از سامانه نامشخص است؛ رزرو حفظ شد تا درخواست تکراری یا هزینهٔ دوباره ایجاد نشود. درخواست را دوباره ارسال نکن.",
    }, 503, cors);
  }
}
