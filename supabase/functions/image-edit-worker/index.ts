import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { estimateFlux2Klein4bNeurons, reportedCloudflareNeurons, reserveCloudflareAi, settleCloudflareAi } from "../armex-api/cloudflare-ai-quota.ts";

const MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const BUCKET = "lokal-ai-images";
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
const workerId = crypto.randomUUID();
type Db = SupabaseClient<any, "public", "public", any, any>;

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("missing_" + name.toLowerCase());
  return value;
}
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
}
async function sha256(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function authorized(db: Db, supplied: string): Promise<boolean> {
  if (!supplied || supplied.length < 40 || supplied.length > 256) return false;
  const digest = await sha256(supplied);
  const { data, error } = await db.from("armex_image_edit_worker_auth").select("secret_hash").limit(5);
  if (error || !Array.isArray(data)) return false;
  return data.some((row) => safeEqual(String(row.secret_hash || ""), digest));
}
function bytesFromBase64(value: string): { bytes: Uint8Array; mime: string; extension: string } {
  const clean = value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const binary = atob(clean);
  if (!binary.length || binary.length > MAX_OUTPUT_BYTES) throw new Error("provider_output_size_invalid");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { bytes, mime: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { bytes, mime: "image/jpeg", extension: "jpg" };
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") {
    return { bytes, mime: "image/webp", extension: "webp" };
  }
  const signature = Array.from(bytes.slice(0, 8), (v) => v.toString(16).padStart(2, "0")).join("");
  throw new Error("provider_output_signature_" + signature);
}
function referenceImage(bytes: Uint8Array, path: string, contentType: string): { bytes: Uint8Array; mime: string; extension: string } {
  const cleanType = contentType.toLowerCase().split(";")[0].trim();
  const ext = path.toLowerCase().split(".").pop() || "";
  const mime = cleanType === "image/png" || ext === "png"
    ? "image/png"
    : cleanType === "image/webp" || ext === "webp"
    ? "image/webp"
    : cleanType === "image/jpeg" || cleanType === "image/jpg" || ext === "jpg" || ext === "jpeg"
    ? "image/jpeg"
    : "";
  if (!mime) throw new Error("image_edit_input_type_unsupported");
  return { bytes, mime, extension: mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg" };
}
function outputDimensions(): { width: number; height: number } {
  // A bounded 4:3 canvas is the model's fast default and keeps output sizes predictable.
  // The model preserves composition from the references; dimensions are independent of input metadata.
  const width = 1024;
  const height = 768;
  return { width, height };
}
async function callFlux(
  db: Db, accountId: string, token: string, prompt: string,
  images: Array<{ bytes: Uint8Array; mime: string; extension: string }>, reservationKey: string,
) {
  const form = new FormData();
  form.set("prompt", prompt);
  const dimensions = outputDimensions();
  form.set("width", String(dimensions.width));
  form.set("height", String(dimensions.height));
  for (let i = 0; i < images.length; i++) {
    form.set("input_image_" + i, new Blob([new Uint8Array(images[i].bytes).buffer], { type: images[i].mime }), "reference-" + i + "." + images[i].extension);
  }
  const quota = await reserveCloudflareAi(db, {
    reservationKey,
    operation: "image_edit_flux_inference",
    model: MODEL,
    estimatedNeurons: estimateFlux2Klein4bNeurons(images),
  });
  if (!quota.ok) throw new Error(quota.code);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 110_000);
  let actualNeurons: number | null = null;
  let accountingSource = "conservative_reservation_after_provider_error";
  try {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/ai/run/" + MODEL,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: form,
        signal: controller.signal,
      },
    );
    const raw = await response.text();
    if (!response.ok) {
      const code = "cloudflare_http_" + response.status;
      console.error("Image edit model request failed", { status: response.status, detail: raw.slice(0, 300) });
      const error = new Error(code);
      (error as Error & { retryable?: boolean }).retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw error;
    }
    let payload: any;
    try { payload = JSON.parse(raw); } catch { throw new Error("provider_response_invalid_json"); }
    actualNeurons = reportedCloudflareNeurons(response, payload);
    accountingSource = actualNeurons === null ? "conservative_reservation_missing_provider_neuron_metadata" : "cloudflare_provider_neuron_metadata";
    const image = payload?.result?.image || payload?.image;
    if (typeof image !== "string" || !image) throw new Error("provider_output_missing");
    return bytesFromBase64(image);
  } finally {
    clearTimeout(timeout);
    await settleCloudflareAi(db, quota.reservation.reservation_id, actualNeurons, accountingSource);
  }
}
async function failJob(db: Db, jobId: string, code: string, retryable: boolean) {
  const { data, error } = await db.rpc("armex_fail_image_edit_job", {
    p_job_id: jobId,
    p_worker_id: workerId,
    p_error_code: code.slice(0, 80),
    p_retryable: retryable,
  });
  if (error) throw new Error("image_edit_fail_rpc_" + error.code);
  return data;
}
async function processOne(db: Db, accountId: string, apiToken: string) {
  const { data: job, error } = await db.rpc("armex_claim_image_edit_job", { p_worker_id: workerId });
  if (error) throw new Error("image_edit_claim_" + error.code);
  if (!job) return { worked: false };
  const id = String(job.job_id);
  if (String(job.model || "") !== MODEL) {
    const { error: restoreError } = await db.from("armex_image_edit_jobs").update({
      locked_by: String(job.request_id || ""),
      lease_expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id).eq("status", "processing").eq("locked_by", workerId);
    if (restoreError) throw new Error("image_edit_wrong_model_lease_restore_" + restoreError.code);
    console.warn("Image edit worker skipped a job owned by another provider", { job_id: id, model: String(job.model || "missing") });
    return { worked: true, status: "unsupported_model_skipped", job_id: id };
  }
  const uploadedOutputPaths: string[] = [];
  try {
    const paths = Array.isArray(job.input_storage_paths) && job.input_storage_paths.length
      ? job.input_storage_paths.map(String)
      : [String(job.input_storage_path || "")];
    if (paths.length < 1 || paths.length > 3 || paths.some((path: string) => !path.startsWith(String(job.user_id) + "/edit/"))) {
      throw new Error("image_edit_input_paths_invalid");
    }
    // One queued job always consumes one daily quota slot. By default, each
    // source is edited in isolation. Only an explicit user request for a
    // collage/merge sends the selected references together in one model call.
    const storedPrompt = String(job.prompt || "");
    const modeMatch = storedPrompt.match(/^\[\[LOKAL_IMAGE_MODE:(COMPOSITE|INDEPENDENT)\]\]\s*/);
    const processingMode = modeMatch?.[1] || "INDEPENDENT";
    const prompt = storedPrompt.replace(/^\[\[LOKAL_IMAGE_MODE:(?:COMPOSITE|INDEPENDENT)\]\]\s*/, "");
    const outputs: Array<{ path: string; bytes: number; mime: string }> = [];
    if (processingMode === "COMPOSITE" && paths.length > 1) {
      const references: Array<{ bytes: Uint8Array; mime: string; extension: string }> = [];
      for (let i = 0; i < paths.length; i++) {
        const { data: file, error: downloadError } = await db.storage.from(BUCKET).download(paths[i]);
        if (downloadError || !file || file.size <= 0 || file.size > MAX_INPUT_BYTES) {
          throw new Error("image_edit_input_download_" + (i + 1));
        }
        references.push(referenceImage(new Uint8Array(await file.arrayBuffer()), paths[i], file.type));
      }
      const { error: heartbeatError } = await db.rpc("armex_heartbeat_image_edit_job", {
        p_job_id: id, p_worker_id: workerId,
      });
      if (heartbeatError) throw new Error("image_edit_lease_heartbeat_" + heartbeatError.code);
      const output = await callFlux(db, accountId, apiToken, prompt, references, id + ":flux-composite:" + workerId);
      const outputPath = String(job.user_id) + "/edit/" + String(job.request_id) +
        "-output-1." + output.extension;
      const { error: uploadError } = await db.storage.from(BUCKET).upload(outputPath, output.bytes, {
        contentType: output.mime, upsert: true, cacheControl: "3600",
      });
      if (uploadError) throw new Error("image_edit_output_storage_1_" + uploadError.name);
      outputs.push({ path: outputPath, bytes: output.bytes.length, mime: output.mime });
      uploadedOutputPaths.push(outputPath);
    } else {
      for (let i = 0; i < paths.length; i++) {
        const { data: file, error: downloadError } = await db.storage.from(BUCKET).download(paths[i]);
        if (downloadError || !file || file.size <= 0 || file.size > MAX_INPUT_BYTES) {
          throw new Error("image_edit_input_download_" + (i + 1));
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const reference = referenceImage(bytes, paths[i], file.type);
        const { error: heartbeatError } = await db.rpc("armex_heartbeat_image_edit_job", {
          p_job_id: id, p_worker_id: workerId,
        });
        if (heartbeatError) throw new Error("image_edit_lease_heartbeat_" + heartbeatError.code);
        const output = await callFlux(db, accountId, apiToken, prompt, [reference], id + ":flux-" + (i + 1) + ":" + workerId);
        const outputPath = String(job.user_id) + "/edit/" + String(job.request_id) +
          "-output-" + (i + 1) + "." + output.extension;
        const { error: uploadError } = await db.storage.from(BUCKET).upload(outputPath, output.bytes, {
          contentType: output.mime, upsert: true, cacheControl: "3600",
        });
        if (uploadError) throw new Error("image_edit_output_storage_" + (i + 1) + "_" + uploadError.name);
        outputs.push({ path: outputPath, bytes: output.bytes.length, mime: output.mime });
        uploadedOutputPaths.push(outputPath);
      }
    }
    const outputPaths = outputs.map((item) => item.path);
    const { data: completed, error: completeError } = await db.rpc("armex_complete_image_edit_job_multi", {
      p_job_id: id, p_worker_id: workerId, p_output_storage_paths: outputPaths,
    });
    if (completeError || completed !== true) {
      const { data: observed } = await db.from("armex_image_edit_jobs")
        .select("status,output_storage_paths").eq("id", id).maybeSingle();
      const observedPaths = Array.isArray(observed?.output_storage_paths) ? observed.output_storage_paths : [];
      if (observed?.status !== "completed" || JSON.stringify(observedPaths) !== JSON.stringify(outputPaths)) {
        await db.storage.from(BUCKET).remove(outputPaths);
        throw new Error("image_edit_finalize_" + (completeError?.code || "lease_lost"));
      }
    }
    return {
      worked: true, status: "completed", job_id: id,
      output_count: outputs.length, output_bytes: outputs.reduce((sum, item) => sum + item.bytes, 0),
    };
  } catch (error) {
    if (uploadedOutputPaths.length) await db.storage.from(BUCKET).remove(uploadedOutputPaths);
    const code = error instanceof Error ? error.message : "image_edit_worker_error";
    const retryable = (error as Error & { retryable?: boolean })?.retryable === true ||
      code.includes("timeout") || code.includes("storage") || code.includes("download") ||
      code.includes("429") || code.includes("500") || code.includes("502") || code.includes("503");
    await failJob(db, id, code, retryable);
    console.error("Image edit job failed", { job_id: id, code: code.slice(0, 80), retryable });
    return { worked: true, status: retryable ? "retry_scheduled" : "failed", job_id: id, error: code.slice(0, 80) };
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ success: false, error: "method_not_allowed" }, 405);
  try {
    const db = createClient(required("SUPABASE_URL"), required("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    if (!await authorized(db, request.headers.get("x-worker-secret") || "")) {
      return json({ success: false, error: "unauthorized" }, 401);
    }
    let payload: any = {};
    try { payload = await request.json(); } catch { return json({ success: false, error: "invalid_json" }, 400); }
    const accountId = typeof payload?.cloudflare_account_id === "string" ? payload.cloudflare_account_id.trim() : "";
    const apiToken = typeof payload?.cloudflare_api_token === "string" ? payload.cloudflare_api_token.trim() : "";
    if (!accountId || !apiToken) return json({ success: false, error: "worker_credentials_missing" }, 503);
    const result = await processOne(db, accountId, apiToken);
    return result.worked ? json({ success: true, ...result }) : new Response(null, { status: 204 });
  } catch (error) {
    console.error("Image edit worker invocation failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    return json({ success: false, error: "worker_failed" }, 500);
  }
});
