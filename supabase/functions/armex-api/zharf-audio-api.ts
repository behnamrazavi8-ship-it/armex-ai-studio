import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://platform.zharf.ai/v1";
const BUCKET = "lokal-zharf-audio";
const MARKUP_TOMAN = 10_000;
const MAX_TEXT = 10_000;
const MAX_UPLOAD = 25 * 1024 * 1024;
const MAX_OUTPUT = 50 * 1024 * 1024;
type Row = Record<string, unknown>;
type Task = "tts" | "stt" | "music" | "effects";
const object = (value: unknown): Row | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
const json = (data: Row, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors,
  } });
const fail = (error: string, status: number, cors: HeadersInit) => json({ success: false, error }, status, cors);
const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const safeProviderId = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value) ? value : "";
function safeProviderFailureDetail(payload: Row): string | null {
  const error = object(payload.error) || object(payload.failure) || {};
  const candidates = [
    error.code, error.type, error.message, error.reason, error.detail,
    typeof payload.error === "string" ? payload.error : null,
    payload.error_code, payload.error_message, payload.error_description,
    payload.failure_reason, payload.message_fa, payload.code, payload.detail, payload.message, payload.reason,
  ];
  const parts = [...new Set(candidates.map((value) => typeof value === "string" ? value.trim() : "")
    .filter(Boolean))].slice(0, 3);
  if (!parts.length) return null;
  return parts.join(" · ")
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [redacted]")
    .replace(/(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|authorization)\s*[:=]\s*[^,;\s]+/gi, "$1=[redacted]")
    .replace(/https?:\/\/[^\s]+/gi, "[URL]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 500);
}
const ceil = (value: number) => Math.ceil(value - 1e-9);
const zharfToToman = (value: number) => ceil(value * 1000);
const asRows = (payload: unknown): Row[] => {
  const root = object(payload);
  const values = Array.isArray(payload) ? payload : Array.isArray(root?.data) ? root.data :
    Array.isArray(root?.models) ? root.models : [];
  return values.map(object).filter((value): value is Row => !!value);
};
const asStrings = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map((item) => {
    const row = object(item); return String(row?.value ?? row?.name ?? item ?? "");
  }).filter(Boolean);
  const row = object(value);
  for (const key of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[key])) return asStrings(row[key]);
  }
  return typeof value === "string" ? [value] : [];
};
// Keep model selection aligned with the public catalog; generic audio-input chat models are not STT jobs.
const taskMatches = (row: Row, task: Task) => {
  const text = [row.id, row.name, row.description, ...asStrings(row.operations)].join(" ").toLowerCase();
  const speechModel = /text.?to.?speech|speech.?synthesis|\btts\b|synthesize|seed.?audio/.test(text);
  const effectModel = /sound.?effect|text.?to.?audio|audio.?effect|mmaudio/.test(text);
  const voiceChanger = /voice.?changer/.test(text);
  if (task === "tts") return speechModel;
  if (task === "stt") return /speech.?to.?text|transcri|automatic.?speech|\bstt\b|\basr\b|whisper|parakeet/.test(text);
  if (task === "music") return /music/.test(text) && !speechModel && !effectModel && !voiceChanger;
  return effectModel || (/audio.?generation/.test(text) && !speechModel && !voiceChanger && !/music/.test(text));
};
async function getCatalog() {
  const response = await fetch(BASE + "/models", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("CATALOG_UNAVAILABLE");
  return asRows(await response.json());
}
function numeric(value: unknown): number | null {
  const row = object(value);
  const raw = row ? row.amount ?? row.value ?? row.price ?? row.rate : value;
  if (raw === null || raw === undefined || raw === "") return null;
  const number = Number(raw);
  return Number.isFinite(number) && number >= 0 ? number : null;
}
type Price = { providerZharf: number; providerToman: number; finalToman: number; basis: string; label: string };
function priceFor(task: Task, model: Row, input: Row): Price | null {
  const p = object(model.pricing) || {};
  const duration = Number(input.duration_seconds || 0);
  const chars = typeof input.text === "string" ? input.text.length : 0;
  const unit = String(p.media_unit || p.billing_unit || p.unit || p.price_unit || "").toLowerCase();
  const first = (keys: string[]) => {
    for (const key of keys) { const value = numeric(p[key]); if (value !== null) return value; }
    return null;
  };
  const perUnit = first(["per_unit", "unit_price", "rate"]);
  let unitPrice: number | null = null, quantity = 0, basis = "", label = "";
  if (task === "tts") {
    unitPrice = first(["per_1000_characters", "per_1k_characters", "per_1k_chars", "per_thousand_characters"]);
    if (unitPrice !== null) {
      quantity = chars / 1000; basis = "per_1000_characters"; label = "هر ۱۰۰۰ نویسه";
    } else if (perUnit !== null && /char|character|text/.test(unit)) {
      // Keep server quoting consistent with /api/audio-catalog normalization.
      const perThousand = /1k|1000|thousand/.test(unit);
      unitPrice = perUnit;
      quantity = perThousand ? chars / 1000 : chars;
      basis = "per_1000_characters"; label = "هر ۱۰۰۰ نویسه";
    } else {
      unitPrice = first(["per_second", "per_audio_second"]) ??
        (/second|sec/.test(unit) ? perUnit : null);
      if (unitPrice === null || duration <= 0) return null;
      quantity = duration; basis = "per_second"; label = "هر ثانیهٔ خروجی";
    }
  } else if (task === "stt") {
    unitPrice = first(["per_minute", "per_audio_minute"]);
    if (unitPrice === null && perUnit !== null && /minute|min/.test(unit)) unitPrice = perUnit;
    if (unitPrice === null || duration <= 0) return null;
    quantity = duration / 60; basis = "per_minute"; label = "هر دقیقهٔ ورودی";
  } else {
    const byDuration = object(p.media_price_by_duration);
    const exact = byDuration ? numeric(byDuration[String(duration)] ?? byDuration[String(duration) + "s"]) : null;
    if (exact !== null) { unitPrice = exact; quantity = 1; basis = "per_generation"; label = "هر قطعه"; }
    else {
      unitPrice = first(["per_generation", "per_track", "per_job"]);
      if (unitPrice === null && perUnit !== null && /track|piece|job|generation|request/.test(unit)) unitPrice = perUnit;
      if (unitPrice !== null) { quantity = 1; basis = "per_generation"; label = "هر درخواست"; }
      else {
        unitPrice = first(["per_minute", "per_audio_minute"]) ??
          (/minute|min/.test(unit) ? perUnit : null);
        if (unitPrice !== null && duration > 0) {
          quantity = duration / 60; basis = "per_minute"; label = "هر دقیقهٔ خروجی";
        } else {
          unitPrice = first(["per_second", "per_audio_second"]);
        if (unitPrice === null && perUnit !== null && /second|sec/.test(unit)) unitPrice = perUnit;
        if (unitPrice === null || duration <= 0) return null;
          quantity = duration; basis = "per_second"; label = "هر ثانیهٔ خروجی";
        }
      }
    }
  }
  if (unitPrice === null || !Number.isFinite(quantity) || quantity <= 0) return null;
  const providerZharf = unitPrice * quantity;
  if (!Number.isFinite(providerZharf) || providerZharf <= 0 || providerZharf > 1_000_000) return null;
  const providerToman = zharfToToman(providerZharf);
  return { providerZharf, providerToman, finalToman: providerToman + MARKUP_TOMAN, basis, label };
}
async function provider(apiKey: string, path: string, init: RequestInit) {
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", "Bearer " + apiKey);
  headers.set("Accept", headers.get("Accept") || "application/json");
  return await fetch(BASE + path, { ...init, headers, signal: init.signal || AbortSignal.timeout(60_000) });
}
function extension(mime: string) {
  const type = mime.split(";")[0].toLowerCase();
  const map: Record<string, string> = {
    "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
    "audio/flac": "flac", "audio/ogg": "ogg", "audio/opus": "opus", "audio/aac": "aac",
    "audio/mp4": "m4a", "audio/webm": "webm", "audio/pcm": "pcm",
  };
  return map[type] || "";
}
function validAudio(bytes: Uint8Array, mime: string) {
  if (bytes.length < 12) return false;
  const ascii = (start: number, length: number) => String.fromCharCode(...bytes.slice(start, start + length));
  if (mime.includes("mpeg") || mime.includes("mp3")) return bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33 ||
    bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  if (mime.includes("wav")) return ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE";
  if (mime.includes("ogg") || mime.includes("opus")) return ascii(0, 4) === "OggS";
  if (mime.includes("flac")) return ascii(0, 4) === "fLaC";
  if (mime.includes("mp4") || mime.includes("m4a")) return ascii(4, 4) === "ftyp";
  if (mime.includes("webm")) return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  return false;
}
async function sign(db: SupabaseClient, path: string) {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error("AUDIO_SIGN_FAILED");
  return data.signedUrl;
}
async function uploadOutput(db: SupabaseClient, userId: string, jobId: string, bytes: Uint8Array, mime: string) {
  if (!mime.startsWith("audio/") || !extension(mime) || bytes.length <= 0 || bytes.length > MAX_OUTPUT) throw new Error("INVALID_AUDIO_OUTPUT");
  const path = userId + "/output/" + jobId + "." + extension(mime);
  const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
  if (error) throw new Error("AUDIO_OUTPUT_STORE_FAILED");  return path;
}
async function deleteInput(db: SupabaseClient, userId: string, pathValue: unknown) {
  const path = typeof pathValue === "string" ? pathValue : "";
  if (!path || !path.startsWith(userId + "/input/") || path.includes("..")) return;
  await db.storage.from(BUCKET).remove([path]);}
async function failJob(db: SupabaseClient, jobId: string, code: string) {
  const { data, error } = await db.rpc("armex_fail_zharf_audio_job", {
    p_job_id: jobId, p_terminal_status: "failed", p_error_code: code.slice(0, 80),
  });
  if (error || data !== true) throw new Error("AUDIO_REFUND_NOT_CONFIRMED");
}
async function settle(db: SupabaseClient, jobId: string, providerZharf: number, path: string | null, mime: string | null, transcript: string | null) {
  const { data, error } = await db.rpc("armex_settle_zharf_audio_job", {
    p_job_id: jobId, p_provider_cost_zharf: providerZharf, p_storage_path: path,
    p_mime_type: mime, p_transcript_text: transcript,
  });
  const result = object(data);
  if (error || result?.success !== true) {
    if (result?.code === "billing_review") return { billingReview: true, final_cost_toman: result.final_cost_toman };
    throw new Error("AUDIO_SETTLEMENT_NOT_CONFIRMED");
  }
  return { billingReview: false, final_cost_toman: Number(result.final_cost_toman) };
}
async function reserve(db: SupabaseClient, userId: string, body: Row, task: Task, model: string, text: string | null, params: Row, price: Price) {
  if (!isUuid(body.request_id)) throw new Error("REQUEST_ID_REQUIRED");
  const { data, error } = await db.rpc("armex_reserve_zharf_audio_job", {
    p_user_id: userId, p_request_id: body.request_id, p_task: task, p_model: model,
    p_input_text: text, p_parameters: params, p_reserved_toman: price.finalToman,
  });
  const result = object(data);
  if (error || result?.success !== true || !isUuid(result.job_id)) {
    if (result?.code === "insufficient_credits") throw new Error("INSUFFICIENT_CREDITS");
    if (result?.code === "submission_reconciliation_required") throw new Error("AUDIO_RECONCILIATION_REQUIRED");
    if (result?.code === "request_id_conflict") throw new Error("REQUEST_ID_CONFLICT");
    throw new Error("AUDIO_RESERVATION_FAILED");
  }
  return { id: result.job_id, duplicate: result.duplicate === true, status: String(result.status || "reserved") };
}
async function markSubmitting(db: SupabaseClient, jobId: string) {
  const { data, error } = await db.rpc("armex_mark_zharf_audio_submission", {
    p_job_id: jobId, p_status: "submitting", p_error_code: null,
  });
  if (error || data !== true) throw new Error("AUDIO_SUBMISSION_STATE_FAILED");
}
async function quote(taskValue: string, body: Row, cors: HeadersInit) {
  if (!["tts", "stt", "music", "effects"].includes(taskValue)) return fail("نوع درخواست صوتی معتبر نیست.", 400, cors);
  const task = taskValue as Task, modelId = String(body.model || ""), text = typeof body.text === "string" ? body.text : "";
  if (!modelId || text.length > MAX_TEXT) return fail("مدل یا متن درخواست معتبر نیست.", 400, cors);
  const duration = Number(body.duration_seconds || 0);
  if (!Number.isFinite(duration) || duration < 0 || duration > 3600) return fail("مدت درخواست معتبر نیست.", 400, cors);
  try {
    const models = await getCatalog(), model = models.find((item) => String(item.id) === modelId && taskMatches(item, task));
    if (!model) return fail("مدل انتخاب‌شده در کاتالوگ زندهٔ ژرف برای این قابلیت پیدا نشد.", 400, cors);
    const price = priceFor(task, model, { text, duration_seconds: duration });
    if (!price) return fail("تعرفهٔ قابل محاسبه برای این مدل و تنظیمات در کاتالوگ موجود نیست.", 422, cors);
    return json({ success: true, model: modelId, task, price_toman: price.finalToman,
      provider_price_toman: price.providerToman, markup_toman: MARKUP_TOMAN,
      pricing_basis: price.basis, unit_label: price.label }, 200, cors);
  } catch { return fail("کاتالوگ یا تعرفهٔ زندهٔ ژرف در دسترس نیست.", 503, cors); }
}
async function createUpload(db: SupabaseClient, userId: string, body: Row | null, cors: HeadersInit) {
  const size = Number(body?.size_bytes), mime = String(body?.mime_type || "").split(";")[0].toLowerCase();
  if (!Number.isInteger(size) || size <= 0 || size > MAX_UPLOAD || !mime.startsWith("audio/") || !extension(mime)) {
    return fail("فایل صوتی نامعتبر است یا از سقف ۲۵ مگابایت بیشتر است.", 413, cors);
  }
  const path = userId + "/input/" + crypto.randomUUID() + "." + extension(mime);
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.token) return fail("مجوز بارگذاری خصوصی فایل صادر نشد.", 503, cors);
  return json({ success: true, bucket: BUCKET, path: data.path || path, token: data.token }, 200, cors);
}
async function create(db: SupabaseClient, userId: string, body: Row, cors: HeadersInit) {
  const taskValue = String(body.task || ""), task = taskValue as Task;
  if (!["tts", "stt", "music", "effects"].includes(taskValue)) return fail("نوع درخواست صوتی معتبر نیست.", 400, cors);
  const modelId = String(body.model || ""), text = typeof body.text === "string" ? body.text.trim() : "";
  if (!modelId || text.length > MAX_TEXT || (task !== "stt" && !text)) return fail("مدل یا متن درخواست معتبر نیست.", 400, cors);
  const duration = Number(body.duration_seconds || 0);
  if (!Number.isFinite(duration) || duration < 0 || duration > 3600) return fail("مدت درخواست معتبر نیست.", 400, cors);
  const apiKey = Deno.env.get("ZHARF_API_KEY")?.trim();
  if (!apiKey) return fail("کلید امن ژرف در سرور تنظیم نشده است.", 503, cors);
  let localId = "";
  try {
    const models = await getCatalog(), model = models.find((item) => String(item.id) === modelId && taskMatches(item, task));
    if (!model) return fail("مدل در کاتالوگ زندهٔ ژرف برای این قابلیت موجود نیست.", 400, cors);
    const modelParams = object(model.params) || {};
    const allowedDurations = asStrings(modelParams.duration_seconds || modelParams.duration)
      .map(Number).filter((value) => Number.isInteger(value) && value > 0);
    if ((task === "music" || task === "effects") && duration > 0 &&
        allowedDurations.length && !allowedDurations.includes(duration)) {
      return fail("مدت انتخاب‌شده در گزینه‌های همین مدل ژرف نیست؛ هیچ اعتباری رزرو نشد.", 400, cors);
    }
    if (task === "music" && body.instrumental === true && modelParams.force_instrumental === undefined) {
      return fail("این مدل حالت بی‌کلام را پشتیبانی نمی‌کند؛ هیچ اعتباری رزرو نشد.", 400, cors);
    }
    const price = priceFor(task, model, { text, duration_seconds: duration });
    if (!price) return fail("تعرفهٔ این درخواست قابل محاسبه نیست؛ هیچ اعتباری رزرو نشد.", 422, cors);
    let params: Row = { duration_seconds: duration, response_format: String(body.response_format || "mp3") };
    if (task === "tts") params = { ...params, voice: String(body.voice || ""), speed: Number(body.speed || 1), language: String(body.language || "") };
    if (task === "stt") params = { ...params, language: String(body.language || ""), input_audio_path: String(body.input_audio_path || "") };
    const reservation = await reserve(db, userId, body, task, modelId, task === "stt" ? null : text, params, price);
    localId = reservation.id;
    if (reservation.duplicate) {
      if (reservation.status === "completed") {
        const { data: old } = await db.from("armex_zharf_audio_jobs").select("*").eq("id", localId).eq("user_id", userId).maybeSingle();
        return json({ success: true, job: { id: localId, status: "completed", transcript: old?.transcript_text,
          audio_url: old?.output_storage_path ? await sign(db, String(old.output_storage_path)) : null,
          mime_type: old?.output_mime_type, final_cost_toman: old?.final_cost_toman } }, 200, cors);
      }
      return json({ success: true, job: { id: localId, status: reservation.status } }, 202, cors);
    }
    await markSubmitting(db, localId);
    if (task === "stt") {
      const inputPath = String(body.input_audio_path || "");
      if (!inputPath.startsWith(userId + "/input/") || inputPath.includes("..")) {
        await failJob(db, localId, "invalid_upload_path"); return fail("مسیر فایل بارگذاری‌شده معتبر نیست؛ اعتبار آزاد شد.", 400, cors);
      }
      const { data: file, error } = await db.storage.from(BUCKET).download(inputPath);
      if (error || !file || file.size <= 0 || file.size > MAX_UPLOAD) {
        await failJob(db, localId, "audio_upload_missing"); return fail("فایل صوتی بارگذاری‌شده پیدا نشد؛ اعتبار آزاد شد.", 404, cors);
      }
      const mime = (file.type || String(body.mime_type || "")).split(";")[0].toLowerCase();
      if (!mime.startsWith("audio/") || !extension(mime)) {
        await failJob(db, localId, "invalid_audio_mime"); await deleteInput(db, userId, inputPath);
        return fail("قالب فایل صوتی پشتیبانی نمی‌شود؛ اعتبار آزاد شد.", 415, cors);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!validAudio(bytes, mime)) {
        await failJob(db, localId, "invalid_audio_signature"); await deleteInput(db, userId, inputPath);
        return fail("ساختار فایل صوتی معتبر نیست؛ اعتبار آزاد شد.", 415, cors);
      }
      const form = new FormData();
      form.append("model", modelId); form.append("file", new Blob([bytes], { type: mime }), "input." + extension(mime));
      if (params.language) form.append("language", String(params.language));
      const response = await provider(apiKey, "/audio/transcriptions", { method: "POST", headers: { "Idempotency-Key": localId }, body: form });
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status)) {
          await failJob(db, localId, "provider_rejected_" + response.status); await deleteInput(db, userId, inputPath);
          return fail("ژرف فایل صوتی را نپذیرفت؛ اعتبار آزاد شد.", 502, cors);
        }
        await db.rpc("armex_mark_zharf_audio_submission", { p_job_id: localId, p_status: "submission_unknown", p_error_code: "provider_http_" + response.status });
        return json({ success: false, job: { id: localId, status: "submission_unknown" }, error: "پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شد." }, 503, cors);
      }
      const result = object(await response.json().catch(() => null)), transcript = String(result?.text || result?.transcript || "");
      if (!transcript) {
        await db.from("armex_zharf_audio_jobs").update({ status: "billing_review", error_code: "provider_transcript_unreadable", updated_at: new Date().toISOString() }).eq("id", localId).eq("user_id", userId);
        return json({ success: false, job: { id: localId, status: "billing_review" }, error: "پاسخ ژرف متن قابل‌خواندن نداشت؛ رزرو برای بررسی حفظ شد." }, 202, cors);
      }
      const usage = object(result?.usage) || {}, seconds = Number(usage.duration_seconds ?? usage.audio_seconds ?? usage.seconds ?? duration);
      const actual = priceFor(task, model, { duration_seconds: seconds });
      if (!actual) {
        await db.from("armex_zharf_audio_jobs").update({ status: "billing_review", transcript_text: transcript, error_code: "provider_usage_unverified", updated_at: new Date().toISOString() }).eq("id", localId).eq("user_id", userId);
        await deleteInput(db, userId, inputPath);
        return json({ success: true, job: { id: localId, status: "billing_review", transcript }, transcript, error: "متن آماده است اما مصرف واقعی قابل تأیید نبود؛ رزرو حفظ شد." }, 202, cors);
      }
      const settled = await settle(db, localId, actual.providerZharf, null, null, transcript);
      await deleteInput(db, userId, inputPath);
      return json({ success: true, job: { id: localId, status: settled.billingReview ? "billing_review" : "completed",
        transcript, final_cost_toman: settled.final_cost_toman } }, settled.billingReview ? 202 : 200, cors);
    }
    const voice = String(body.voice || "");
    if (voice && !asStrings(modelParams.voice || modelParams.voices || model.voices).includes(voice)) {
      await failJob(db, localId, "unsupported_voice"); return fail("صدای انتخاب‌شده در مشخصات مدل موجود نیست؛ اعتبار آزاد شد.", 400, cors);
    }
    const useMusicEndpoint = task === "music" || task === "effects" ||      (task === "tts" && (price.basis === "per_second" || /seed.?audio/i.test(modelId)));
    if (!useMusicEndpoint) {
      const modelParams = object(model.params) || {};
      const payload: Row = { model: modelId, input: text, ...(voice ? { voice } : {}),
        response_format: String(body.response_format || "mp3"),
        ...(modelParams.speed ? { speed: Math.max(0.25, Math.min(4, Number(body.speed || 1))) } : {}),
        ...(modelParams.language && body.language ? { language: String(body.language) } : {}) };
      const response = await provider(apiKey, "/audio/speech", { method: "POST", headers: {
        "Content-Type": "application/json", "Idempotency-Key": localId,
      }, body: JSON.stringify(payload) });
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status)) {
          await failJob(db, localId, "provider_rejected_" + response.status);
          return fail("ژرف درخواست تبدیل متن به گفتار را نپذیرفت؛ اعتبار آزاد شد.", 502, cors);
        }
        await db.rpc("armex_mark_zharf_audio_submission", { p_job_id: localId, p_status: "submission_unknown", p_error_code: "provider_http_" + response.status });
        return json({ success: false, job: { id: localId, status: "submission_unknown" }, error: "پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شد." }, 503, cors);
      }
      const requestedFormat = String(body.response_format || "mp3").toLowerCase();
      const fallbackMime = requestedFormat === "wav" ? "audio/wav" : requestedFormat === "flac" ? "audio/flac" : requestedFormat === "ogg" ? "audio/ogg" : "audio/mpeg";
      const responseMime = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
      const mime = responseMime.startsWith("audio/") ? responseMime : fallbackMime;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const path = await uploadOutput(db, userId, localId, bytes, mime);
      const settled = await settle(db, localId, price.providerZharf, path, mime, null);
      return json({ success: true, job: { id: localId, status: settled.billingReview ? "billing_review" : "completed",
        audio_url: await sign(db, path), mime_type: mime, final_cost_toman: settled.final_cost_toman } }, settled.billingReview ? 202 : 200, cors);
    }
    // Zharf's music API accepts prompt, duration_seconds, lyrics_prompt,
    // force_instrumental, voice and seed. Do not send UI-only fields such as
    // text, response_format/format, volume or the legacy instrumental/lyrics names.
    const payload: Row = {
      model: modelId,
      prompt: text,
      ...(duration > 0 ? { duration_seconds: duration } : {}),
      ...(typeof body.lyrics === "string" && body.lyrics.trim()
        ? { lyrics_prompt: body.lyrics.trim().slice(0, 5000) } : {}),
      ...(typeof body.instrumental === "boolean" && modelParams.force_instrumental !== undefined
        ? { force_instrumental: body.instrumental } : {}),
      ...(voice ? { voice } : {}),
      ...(modelParams.seed !== undefined && body.seed !== null && body.seed !== undefined &&
          body.seed !== "" && Number.isSafeInteger(Number(body.seed))
        ? { seed: Number(body.seed) } : {}),
    };
    const response = await provider(apiKey, "/music/generations", { method: "POST", headers: {
      "Content-Type": "application/json", "Idempotency-Key": localId,
    }, body: JSON.stringify(payload) });
    const result = object(await response.json().catch(() => null));
    const providerId = safeProviderId(result?.id ?? object(result?.data)?.id ?? result?.job_id);
    if (!response.ok) {
      if (providerId && (response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500)) {
        const { data, error } = await db.rpc("armex_attach_zharf_audio_provider_id", { p_job_id: localId, p_provider_job_id: providerId });
        if (!error && data === true) return json({ success: true, job: { id: localId, status: "processing" }, provider_job_id: providerId }, 202, cors);
      }
      if (response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status)) {
        const errorDetail = safeProviderFailureDetail(result || {});
        if (errorDetail) {
          const { error: detailError } = await db.from("armex_zharf_audio_jobs")
            .update({ error_detail: errorDetail, updated_at: new Date().toISOString() })
            .eq("id", localId).eq("user_id", userId);
          if (detailError) console.error("Zharf audio rejection detail persistence failed", { jobId: localId });
        }
        await failJob(db, localId, "provider_rejected_" + response.status);
        return fail(errorDetail
          ? "ژرف درخواست تولید را نپذیرفت: " + errorDetail + "؛ اعتبار آزاد شد."
          : "ژرف درخواست تولید را نپذیرفت؛ اعتبار آزاد شد.", 502, cors);
      }
      await db.rpc("armex_mark_zharf_audio_submission", { p_job_id: localId, p_status: "submission_unknown", p_error_code: "provider_http_" + response.status });
      return json({ success: false, job: { id: localId, status: "submission_unknown" }, error: "پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شد." }, 503, cors);
    }
    if (!providerId) {
      await db.rpc("armex_mark_zharf_audio_submission", { p_job_id: localId, p_status: "submission_unknown", p_error_code: "provider_id_missing" });
      return json({ success: false, job: { id: localId, status: "submission_unknown" }, error: "ژرف شناسهٔ پیگیری برنگرداند؛ رزرو حفظ شد." }, 503, cors);
    }
    const { data, error } = await db.rpc("armex_attach_zharf_audio_provider_id", { p_job_id: localId, p_provider_job_id: providerId });
    if (error || data !== true) {
      await db.rpc("armex_mark_zharf_audio_submission", { p_job_id: localId, p_status: "submission_unknown", p_error_code: "provider_id_persist_failed" });
      return json({ success: false, job: { id: localId, status: "submission_unknown" }, error: "شناسهٔ ژرف ذخیره نشد؛ رزرو حفظ شد." }, 503, cors);
    }
    return json({ success: true, job: { id: localId, status: "processing" }, provider_job_id: providerId }, 202, cors);
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    console.error("Zharf audio create failed", { code, jobId: localId || null });
    if (localId) {
      await db.rpc("armex_mark_zharf_audio_submission", { p_job_id: localId, p_status: "submission_unknown", p_error_code: "server_error" });
    }
    const message = code === "INSUFFICIENT_CREDITS" ? "اعتبار کیف پول کافی نیست." :
      code === "AUDIO_RECONCILIATION_REQUIRED" ? "درخواست قبلی هنوز تعیین تکلیف نشده؛ برای جلوگیری از ارسال تکراری، درخواست تازه مسدود شد." :
      code === "REQUEST_ID_CONFLICT" ? "شناسهٔ درخواست قبلاً با مشخصات دیگری استفاده شده است." :
      "ثبت درخواست صوتی ناموفق بود؛ اگر رزرو انجام شده باشد، وضعیت آن حفظ شده و درخواست را دوباره ارسال نکن.";
    return fail(message, code === "INSUFFICIENT_CREDITS" ? 402 : 503, cors);
  }
}
async function status(db: SupabaseClient, userId: string, jobId: string, apiKey: string, cors: HeadersInit) {
  if (!isUuid(jobId)) return fail("شناسهٔ درخواست معتبر نیست.", 400, cors);
  const { data: job, error } = await db.from("armex_zharf_audio_jobs").select("*").eq("id", jobId).eq("user_id", userId).maybeSingle();
  if (error || !job) return fail("درخواست صوتی پیدا نشد.", 404, cors);
  if (job.status === "completed" || job.status === "billing_review") {
    return json({ success: true, job: { id: job.id, status: job.status, task: job.task, model: job.model,
      transcript: job.transcript_text, audio_url: job.output_storage_path ? await sign(db, String(job.output_storage_path)) : null,
      mime_type: job.output_mime_type, final_cost_toman: job.final_cost_toman, error_code: job.error_code,
      error_detail: job.error_detail || null } }, 200, cors);
  }
  if (["failed", "canceled", "submission_unknown"].includes(job.status) || !job.provider_job_id) {
    return json({ success: true, job: { id: job.id, status: job.status, error_code: job.error_code,
      error_detail: job.error_detail || null } }, 200, cors);
  }
  const response = await provider(apiKey, "/music/generations/" + encodeURIComponent(String(job.provider_job_id)), { method: "GET" });
  if (!response.ok) return fail("وضعیت پردازش ژرف دریافت نشد.", 502, cors);
  const root = object(await response.json().catch(() => null));
  const data = object(root?.data) || root || {};
  const state = String(data.status || data.state || data.job_status || "").toLowerCase();
  if (["failed", "error", "expired", "canceled", "cancelled"].includes(state)) {
    const errorDetail = safeProviderFailureDetail(data) || safeProviderFailureDetail(root || {}) || null;
    await failJob(db, String(job.id), "provider_" + state);
    if (errorDetail) {
      const { error: detailError } = await db.from("armex_zharf_audio_jobs")
        .update({ error_detail: errorDetail, updated_at: new Date().toISOString() })
        .eq("id", job.id).eq("user_id", userId).eq("status", "failed");
      if (detailError) console.error("Zharf audio failure detail persistence failed", { jobId: job.id });
    }
    console.error("Zharf audio provider job failed", {
      jobId: job.id, model: job.model, providerStatus: state, providerError: errorDetail || "not_provided",
    });
    return json({ success: true, job: { id: job.id, status: "failed", refunded: true,
      error_code: "provider_" + state, error_detail: errorDetail } }, 200, cors);
  }
  if (["succeeded", "completed", "ready", "success", "done", "finished"].includes(state)) {
    const outputs = Array.isArray(data.results) ? data.results : Array.isArray(data.artifacts) ? data.artifacts :
      Array.isArray(data.outputs) ? data.outputs : [];
    const first = object(outputs[0]) || object(data.output) || object(data.result) || {};
    const rawUrl = (typeof outputs[0] === "string" ? outputs[0] : null) ??
      first.url ?? first.audio_url ?? first.file_url ?? data.audio_url ?? data.url;
    if (typeof rawUrl !== "string") return json({ success: true, job: { id: job.id, status: "processing" } }, 202, cors);
    const url = new URL(rawUrl, BASE + "/");
    if (url.origin !== "https://platform.zharf.ai" || !url.pathname.startsWith("/v1/")) throw new Error("UNTRUSTED_AUDIO_ARTIFACT_URL");
    const file = await fetch(url.toString(), { headers: { Authorization: "Bearer " + apiKey, Accept: "audio/*" }, signal: AbortSignal.timeout(60_000) });
    if (!file.ok) throw new Error("AUDIO_ARTIFACT_DOWNLOAD_FAILED");
    const mime = (file.headers.get("content-type") || String(first.content_type || "audio/mpeg")).split(";")[0].toLowerCase();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const path = await uploadOutput(db, userId, String(job.id), bytes, mime);
    const usage = object(data.usage) || {};
    const cost = numeric(usage.cost_zharf ?? usage.total_cost_zharf ?? data.cost_zharf ?? data.total_cost_zharf);
    if (cost === null) {
      await db.from("armex_zharf_audio_jobs").update({ status: "billing_review", output_storage_path: path,
        output_mime_type: mime, error_code: "provider_cost_unreported", updated_at: new Date().toISOString() })
        .eq("id", job.id).eq("user_id", userId);
      return json({ success: true, job: { id: job.id, status: "billing_review", audio_url: await sign(db, path), mime_type: mime } }, 202, cors);
    }
    const settled = await settle(db, String(job.id), cost, path, mime, null);
    return json({ success: true, job: { id: job.id, status: settled.billingReview ? "billing_review" : "completed",
      audio_url: await sign(db, path), mime_type: mime, final_cost_toman: settled.final_cost_toman } }, settled.billingReview ? 202 : 200, cors);
  }
  const rawProgress = Number(data.progress_percent ?? data.progress);
  const progress = Number.isFinite(rawProgress) ? Math.max(0, Math.min(100, rawProgress <= 1 ? rawProgress * 100 : rawProgress)) : null;
  return json({ success: true, job: { id: job.id, status: state || "processing", progress_percent: progress } }, 202, cors);
}
export async function handleZharfAudioApi(db: SupabaseClient, userId: string, action: string, body: Row | null, jobId: string, cors: HeadersInit) {
  if (action === "zharf_audio_health") {
    if (!Deno.env.get("ZHARF_API_KEY")?.trim()) return json({ success: true, audio_enabled: false, code: "provider_key_missing" }, 200, cors);
    const { error } = await db.from("armex_zharf_audio_jobs").select("id").limit(1);
    if (error) return json({ success: true, audio_enabled: false, code: "audio_schema_missing" }, 200, cors);
    const { data, error: bucketError } = await db.storage.getBucket(BUCKET);
    if (bucketError || !data || data.public !== false) return json({ success: true, audio_enabled: false, code: "audio_storage_missing" }, 200, cors);
    return json({ success: true, audio_enabled: true, provider: "zharf", markup_toman: MARKUP_TOMAN }, 200, cors);
  }
  if (action === "zharf_audio_quote") return body ? await quote(String(body.task || ""), body, cors) : fail("مشخصات تعرفه معتبر نیست.", 400, cors);
  if (action === "zharf_audio_upload") return await createUpload(db, userId, body, cors);
  if (action === "zharf_audio_delete_upload") {
    await deleteInput(db, userId, body?.input_audio_path);
    return json({ success: true }, 200, cors);
  }
  if (action === "zharf_audio_history") {
    const primaryHistory = await db.from("armex_zharf_audio_jobs")
      .select("id,task,model,status,transcript_text,output_storage_path,output_mime_type,final_cost_toman,error_code,error_detail,created_at")
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(40);
    let data = primaryHistory.data as Row[] | null;
    let historyError = primaryHistory.error;
    // Keep history readable on an environment where the additive diagnostics migration is not applied yet.
    if (historyError && /error_detail/i.test(historyError.message || "")) {
      const fallbackHistory = await db.from("armex_zharf_audio_jobs")
        .select("id,task,model,status,transcript_text,output_storage_path,output_mime_type,final_cost_toman,error_code,created_at")
        .eq("user_id", userId).order("created_at", { ascending: false }).limit(40);
      data = fallbackHistory.data as Row[] | null;
      historyError = fallbackHistory.error;
    }
    if (historyError) return fail("کتابخانهٔ صدا در دسترس نیست.", 503, cors);
    const jobs = await Promise.all((data || []).map(async (item: Row) => ({
      id: item.id, task: item.task, model: item.model, status: item.status, transcript: item.transcript_text,
      audio_url: item.output_storage_path ? await sign(db, String(item.output_storage_path)).catch(() => null) : null,
      mime_type: item.output_mime_type, final_cost_toman: item.final_cost_toman, error_code: item.error_code,
      error_detail: item.error_detail || null, created_at: item.created_at,    })));
    return json({ success: true, jobs }, 200, cors);
  }
  if (action === "zharf_audio_status") {    const key = Deno.env.get("ZHARF_API_KEY")?.trim();
    if (!key) return fail("کلید امن ژرف در سرور تنظیم نشده است.", 503, cors);
    try { return await status(db, userId, jobId, key, cors); }
    catch (error) { console.error("Zharf audio status failed", { jobId, code: error instanceof Error ? error.message : "unknown" }); return fail("پیگیری یا ذخیرهٔ خروجی صوتی ناموفق بود؛ رزرو اعتبار حفظ شده است.", 503, cors); }
  }
  if (action === "create_zharf_audio") return body ? await create(db, userId, body, cors) : fail("درخواست تولید صدا معتبر نیست.", 400, cors);
  return fail("عملیات صوتی پشتیبانی نمی‌شود.", 400, cors);
}