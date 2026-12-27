import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const VIDEO_BUCKET = "lokal-chat-media";
const VIDEO_MODEL = "video-wan22";
const MAX_PROMPT_CHARS = 1800;
const json = (data: Record<string, unknown>, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } });
const fail = (error: string, status: number, cors: HeadersInit) =>
  json({ success: false, error }, status, cors);
const validUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

const VIDEO_PRICE_TOMAN = 10_000;

const creditCost = (): number => VIDEO_PRICE_TOMAN;

async function signedVideoUrl(db: SupabaseClient, path: string): Promise<string> {
  const { data, error } = await db.storage.from(VIDEO_BUCKET).createSignedUrl(path, 3600, { download: false });
  if (error || !data?.signedUrl) throw new Error("VIDEO_SIGNING_FAILED");
  return data.signedUrl;
}

function safeJob(job: Record<string, unknown>, videoUrl: string | null = null) {
  return {
    id: job.id,
    status: job.status,
    prompt: job.prompt,
    model: job.model || VIDEO_MODEL,
    cinematic: job.cinematic,
    progress_percent: job.progress_percent ?? null,
    download_stage: job.download_stage ?? null,
    download_progress_percent: job.download_progress_percent ?? null,
    credits_reserved: job.credits_reserved,
    error_code: job.error_code,
    created_at: job.created_at,
    completed_at: job.completed_at,
    video_url: videoUrl,
    conversation_id: job.conversation_id,
  };
}


async function isVideoReconciliationAdmin(db: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await db.auth.admin.getUserById(userId);
    return !error && data.user?.app_metadata?.lokal_payment_admin === true;
  } catch {
    return false;
  }
}

function providerTimestamp(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value < 10_000_000_000 ? value * 1000 : value;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === "string" && value.length <= 64) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function safeProviderGeneration(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(row.id)
    ? row.id
    : null;
  const model = typeof row.model === "string" ? row.model.slice(0, 80) : "";
  if (!id || model !== VIDEO_MODEL) return null;
  const statusValue = typeof row.status === "string" ? row.status.toLowerCase() : "";
  const status = statusValue === "completed" ? "ready"
    : ["processing", "ready", "failed"].includes(statusValue) ? statusValue : "unknown";
  const prompt = typeof row.prompt === "string" ? row.prompt.slice(0, 500) : null;
  const cinematicPrompt = typeof row.cinematic_prompt === "string"
    ? row.cinematic_prompt.slice(0, 500)
    : null;
  return {
    id,
    model,
    status,
    prompt,
    cinematic_prompt: cinematicPrompt,
    created_at: providerTimestamp(row.created_at),
    updated_at: providerTimestamp(row.updated_at),
    completed_at: providerTimestamp(row.completed_at),
  };
}

function normalizedPrompt(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 500);
}
function promptSimilarity(left: unknown, right: unknown): number {
  const a = new Set(normalizedPrompt(left).split(" ").filter((part) => part.length > 1));
  const b = new Set(normalizedPrompt(right).split(" ").filter((part) => part.length > 1));
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap++;
  return overlap / Math.max(a.size, b.size);
}
function buildReadOnlyMatches(localJobs: Record<string, unknown>[], generations: Record<string, unknown>[]): Record<string, unknown>[] {
  const results = localJobs.map((job) => {
    const localTime = Date.parse(String(job.created_at || ""));
    const ranked = generations.map((generation) => {
      const providerTime = Date.parse(String(generation.created_at || ""));
      const delta = Number.isFinite(localTime) && Number.isFinite(providerTime) ? Math.round((providerTime - localTime) / 1000) : null;
      const similarity = Math.max(promptSimilarity(job.prompt, generation.prompt), promptSimilarity(job.prompt, generation.cinematic_prompt));
      return { generation, delta, similarity };
    }).filter((candidate) => candidate.delta !== null && Math.abs(candidate.delta) <= 480)
      .sort((a, b) => Math.abs(a.delta!) - Math.abs(b.delta!) || b.similarity - a.similarity);
    const first = ranked[0]; const second = ranked[1];
    const uniqueNearest = !!first && (!second || Math.abs(second.delta!) - Math.abs(first.delta!) >= 120);
    const supported = !!first && first.similarity >= 0.2;
    const assessment = !first ? "no_candidate" : uniqueNearest && supported ? "likely" : "ambiguous";
    return { lokal_job_id: job.id, lokal_created_at: job.created_at, lokal_prompt: typeof job.prompt === "string" ? job.prompt.slice(0, 500) : null, lokal_status: job.status, candidates: ranked.slice(0, 3).map((candidate) => ({ alpha_generation_id: candidate.generation.id, alpha_status: candidate.generation.status, alpha_created_at: candidate.generation.created_at, delta_seconds: candidate.delta, prompt_similarity: Number(candidate.similarity.toFixed(3)) })), assessment };
  });
  const likelyIds = results.filter((item) => item.assessment === "likely").map((item) => (item.candidates as Record<string, unknown>[])[0]?.alpha_generation_id);
  return results.map((item) => { if (item.assessment !== "likely") return item; const first = (item.candidates as Record<string, unknown>[])[0]; return likelyIds.filter((id) => id === first?.alpha_generation_id).length > 1 ? { ...item, assessment: "ambiguous" } : item; });
}
export async function handleAlphaVideoApi(
  db: SupabaseClient,
  userId: string,
  action: string,
  body: Record<string, unknown> | null,
  jobId: string,
  cors: HeadersInit,
): Promise<Response> {
  if (action === "alpha_video_reconcile") {
    // db is the privileged supabaseAdmin client created only after the caller JWT was verified.
    if (!await isVideoReconciliationAdmin(db, userId)) return fail("دسترسی مجاز نیست.", 403, cors);
    const apiKey = Deno.env.get("ALPHA_API_KEY")?.trim();
    if (!apiKey) return fail("تنظیمات اتصال امن آلفا موجود نیست.", 503, cors);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("https://api.appalpha.ir/v1/generations", { method: "GET", headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" }, signal: controller.signal });
      if (!response.ok) { console.error("Alpha reconciliation list failed", { status: response.status }); return fail("فهرست درخواست‌های آلفا فعلاً در دسترس نیست.", 502, cors); }
      const payload: unknown = await response.json();
      const root = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : null;
      const rows = Array.isArray(payload) ? payload : root && Array.isArray(root.generations) ? root.generations : root && Array.isArray(root.data) ? root.data : root && Array.isArray(root.items) ? root.items : root && Array.isArray(root.requests) ? root.requests : null;
      if (!rows) { console.error("Alpha reconciliation response shape was unexpected"); return fail("ساختار پاسخ فهرست آلفا قابل‌تشخیص نیست.", 502, cors); }
      const generations = rows.map(safeProviderGeneration).filter((item): item is Record<string, unknown> => item !== null).slice(0, 50);
      // Only this authenticated administrator’s own unresolved rows are considered.
      const { data: localRows, error: localError } = await db.from("armex_video_generations").select("id,prompt,model,status,created_at,credits_reserved,request_id,alpha_generation_id,expires_at").eq("user_id", userId).eq("status", "submission_unknown").is("alpha_generation_id", null).order("created_at", { ascending: true }).limit(20);
      if (localError) { console.error("Alpha reconciliation local lookup failed", { code: localError.code }); return fail("درخواست‌های نامشخص LOKAL برای تطبیق در دسترس نیستند.", 503, cors); }
      const unknownJobs = (localRows ?? []).filter((job: Record<string, unknown>) => job.model === VIDEO_MODEL);
      const matches = buildReadOnlyMatches(unknownJobs, generations);
      return json({ success: true, source: "alpha_recent_generations", read_only: true, count: generations.length, local_unknown_count: unknownJobs.length, matches, generations }, 200, cors);
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "AbortError";
      console.error("Alpha reconciliation request failed", { code: timedOut ? "timeout" : "provider_request_failed" });
      return fail("ارتباط امن با فهرست آلفا برقرار نشد.", timedOut ? 504 : 502, cors);
    } finally { clearTimeout(timeout); }
  }
  if (action === "alpha_video_recover") {
    // Read Alpha's recent generations and adopt only a uniquely matched result.
    // This never POSTs to Alpha, creates a generation, or changes wallet credits.
    const apiKey = Deno.env.get("ALPHA_API_KEY")?.trim();
    if (!apiKey) return fail("تنظیمات اتصال امن آلفا موجود نیست.", 503, cors);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("https://api.appalpha.ir/v1/generations", {
        method: "GET",
        headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) return fail("فهرست درخواست‌های آلفا فعلاً در دسترس نیست.", 502, cors);
      const payload: unknown = await response.json();
      const root = payload && typeof payload === "object" && !Array.isArray(payload)
        ? payload as Record<string, unknown> : null;
      const rows = Array.isArray(payload) ? payload
        : root && Array.isArray(root.generations) ? root.generations
        : root && Array.isArray(root.data) ? root.data
        : root && Array.isArray(root.items) ? root.items
        : root && Array.isArray(root.requests) ? root.requests : null;
      if (!rows) return fail("ساختار پاسخ فهرست آلفا قابل‌تشخیص نیست.", 502, cors);
      const generations = rows.map(safeProviderGeneration)
        .filter((item): item is Record<string, unknown> => item !== null).slice(0, 50);
      const { data: localRows, error: localError } = await db.from("armex_video_generations")
        .select("id,prompt,model,status,created_at,alpha_generation_id")
        .eq("user_id", userId).eq("status", "submission_unknown")
        .is("alpha_generation_id", null).order("created_at", { ascending: true }).limit(20);
      if (localError) return fail("درخواست‌های نامشخص LOKAL برای بازیابی در دسترس نیستند.", 503, cors);
      const unknownJobs = (localRows ?? []).filter((job: Record<string, unknown>) => job.model === VIDEO_MODEL);
      const matches = buildReadOnlyMatches(unknownJobs, generations);
      const recovered: string[] = [];
      for (const match of matches) {
        if (match.assessment !== "likely" || !Array.isArray(match.candidates)) continue;
        const candidate = match.candidates[0] as Record<string, unknown> | undefined;
        if (!candidate || !["ready", "processing"].includes(String(candidate.alpha_status)) ||
            Math.abs(Number(candidate.delta_seconds)) > 180 ||
            Number(candidate.prompt_similarity) < 0.5) continue;
        const localId = String(match.lokal_job_id || "");
        const alphaId = String(candidate.alpha_generation_id || "");
        if (!validUuid(localId) || !/^[A-Za-z0-9._:-]{1,120}$/.test(alphaId)) continue;
        const { data: adopted, error: adoptError } = await db.from("armex_video_generations")
          .update({ status: "processing", alpha_generation_id: alphaId })
          .eq("id", localId).eq("user_id", userId).eq("status", "submission_unknown")
          .is("alpha_generation_id", null).select("id").maybeSingle();
        if (adoptError) {
          console.error("Alpha video recovery update failed", { localId, code: adoptError.code });
          continue;
        }
        if (adopted?.id) recovered.push(String(adopted.id));
      }
      return json({ success: true, recovered_job_ids: recovered, checked: unknownJobs.length }, 200, cors);
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "AbortError";
      console.error("Alpha video recovery failed", { code: timedOut ? "timeout" : "provider_request_failed" });
      return fail("بازیابی امن درخواست از آلفا فعلاً ناموفق بود.", timedOut ? 504 : 502, cors);
    } finally { clearTimeout(timeout); }
  }
  if (action === "create_alpha_video") {
    if (!body) return fail("درخواست ساخت ویدئو معتبر نیست.", 400, cors);
    const workerEnabled = Deno.env.get("ALPHA_VIDEO_WORKER_ENABLED")?.trim().toLowerCase() === "true";
    const workerConfigured = Boolean(
      Deno.env.get("ALPHA_API_KEY")?.trim() &&
      Deno.env.get("ALPHA_VIDEO_WORKER_SECRET")?.trim() &&
      Deno.env.get("ALPHA_OUTPUT_HOSTS")?.trim()
    );
    if (!workerEnabled || !workerConfigured) {
      return fail("سرویس ویدئو هنوز در Production فعال نشده است؛ هیچ اعتباری رزرو نشد.", 503, cors);
    }
    const requestId = validUuid(body.request_id) ? body.request_id : "";
    const attachmentId = validUuid(body.attachment_id) ? body.attachment_id : "";
    const conversationId = validUuid(body.conversation_id) ? body.conversation_id : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const cinematic = body.cinematic !== false;
    const credits = creditCost();

    if (!requestId || !attachmentId || !conversationId ||
        !prompt || prompt.length > MAX_PROMPT_CHARS) {
      return fail("شناسه درخواست، تصویر و توضیح معتبر لازم است.", 400, cors);
    }
    if (!credits) {
      return fail("هزینه ساخت ویدئو هنوز در سرور تنظیم نشده است؛ هیچ مبلغی کسر نشد.", 503, cors);
    }

    const { data: attachment, error: attachmentError } = await db.from("armex_chat_attachments")
      .select("id,conversation_id,storage_path,mime_type,status,size_bytes")
      .eq("id", attachmentId).eq("user_id", userId).eq("status", "ready").maybeSingle();
    if (attachmentError || !attachment) return fail("تصویر ورودی پیدا نشد یا هنوز آماده نیست.", 404, cors);
    if (!["image/jpeg", "image/png", "image/webp"].includes(String(attachment.mime_type)) ||
        !String(attachment.storage_path).startsWith(userId + "/")) {
      return fail("فرمت یا مسیر تصویر ورودی معتبر نیست.", 415, cors);
    }
    if (conversationId && attachment.conversation_id !== conversationId) {
      return fail("تصویر به گفتگوی انتخاب‌شده تعلق ندارد.", 403, cors);
    }

    const { data, error } = await db.rpc("armex_create_video_job", {
      p_user_id: userId,
      p_request_id: requestId,
      p_conversation_id: conversationId,
      p_attachment_id: attachmentId,
      p_prompt: prompt,
      p_cinematic: cinematic,
      p_credits: credits,
    });
    if (error || !data) {
      console.error("Alpha video enqueue failed", { requestId, code: error?.code });
      return fail("ثبت درخواست ویدئو انجام نشد؛ اعتبار رزرو نشد.", 500, cors);
    }
    if (data.success !== true) {
      if (data.code === "insufficient_credits") return fail("موجودی کیف پول ویدیو برای ساخت ویدئو کافی نیست.", 402, cors);
      return fail("درخواست ویدئو پذیرفته نشد.", 409, cors);
    }
    return json({
      success: true,
      duplicate: data.duplicate === true,
      job: { id: data.job_id, status: data.status || "queued", conversation_id: data.conversation_id },
      amount_toman: data.credits_reserved,
      price_toman: VIDEO_PRICE_TOMAN,
      message: "درخواست در صف امن قرار گرفت؛ پس از تکمیل Worker خروجی را ذخیره می‌کند.",
    }, 202, cors);
  }

  if (action === "alpha_video_status" || action === "alpha_video_history") {
    let query = db.from("armex_video_generations")
      .select("id,user_id,conversation_id,prompt,model,cinematic,status,progress_percent,download_stage,download_progress_percent,credits_reserved,error_code,output_storage_path,created_at,completed_at")
      .eq("user_id", userId);
    if (action === "alpha_video_status") {
      if (!validUuid(jobId)) return fail("شناسه درخواست معتبر نیست.", 400, cors);
      query = query.eq("id", jobId);
    } else {
      query = query.order("created_at", { ascending: false }).limit(500);
    }
    const { data, error } = await query;
    if (error) {
      console.error("Alpha video history lookup failed", { userId, code: error.code });
      return fail("تاریخچه ویدئو در دسترس نیست؛ ابتدا طرح پایگاه داده باید اعمال شود.", 503, cors);
    }
    const rows = action === "alpha_video_status" ? (data?.[0] ? [data[0]] : []) : (data ?? []);
    if (action === "alpha_video_status" && !rows.length) return fail("درخواست ویدئو پیدا نشد.", 404, cors);
    const jobs = await Promise.all(rows.map(async (job: Record<string, unknown>) => {
      let url: string | null = null;
      if (job.status === "completed" && job.output_storage_path) {
        try { url = await signedVideoUrl(db, String(job.output_storage_path)); }
        catch { /* A later history refresh can mint a fresh signed URL. */ }
      }
      return safeJob(job, url);
    }));
    return action === "alpha_video_status"
      ? json({ success: true, job: jobs[0] }, 200, cors)
      : json({ success: true, jobs }, 200, cors);
  }

  return fail("عملیات ویدئو نامعتبر است.", 400, cors);
}
