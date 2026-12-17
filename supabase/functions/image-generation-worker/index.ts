import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  estimateFlux1SchnellNeurons,
  reportedCloudflareNeurons,
  reserveCloudflareAi,
  settleCloudflareAi,
} from "../armex-api/cloudflare-ai-quota.ts";

const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const BUCKET = "lokal-ai-images";
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
type Db = SupabaseClient<any, "public", "public", any, any>;

const required = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("missing_" + name.toLowerCase());
  return value;
};
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function authorized(db: Db, supplied: string): Promise<boolean> {
  if (supplied.length < 40 || supplied.length > 256) return false;
  const digestBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(supplied));
  const digest = Array.from(new Uint8Array(digestBytes), (value) => value.toString(16).padStart(2, "0")).join("");
  const { data, error } = await db.from("armex_image_generation_worker_auth").select("secret_hash").limit(5);
  if (error || !Array.isArray(data)) return false;
  return data.some((row) => {
    const expected = String(row.secret_hash || "");
    if (expected.length !== digest.length) return false;
    let diff = 0;
    for (let i = 0; i < digest.length; i++) diff |= digest.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  });
}

function decodeImage(encoded: string): { bytes: Uint8Array; mime: string; extension: string } {
  const clean = encoded.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  if (!clean || clean.length > Math.ceil(MAX_OUTPUT_BYTES * 4 / 3) + 8 ||
      clean.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(clean)) {
    throw new Error("invalid_image_provider_base64");
  }
  const binary = atob(clean);
  if (!binary.length || binary.length > MAX_OUTPUT_BYTES) throw new Error("image_output_size_invalid");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { bytes, mime: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { bytes, mime: "image/jpeg", extension: "jpg" };
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") {
    return { bytes, mime: "image/webp", extension: "webp" };
  }
  throw new Error("unsupported_image_provider_format");
}

async function processOne(db: Db, accountId: string, apiToken: string) {
  const workerId = crypto.randomUUID();
  const { data: job, error: claimError } = await db.rpc("armex_claim_image_job", { p_worker_id: workerId });
  if (claimError) throw new Error("image_generation_claim_" + claimError.code);
  if (!job) return { worked: false };

  const jobId = String(job.job_id || "");
  const userId = String(job.user_id || "");
  const requestId = String(job.request_id || "");
  let storagePath = "";
  let uploadAttempted = false;
  let completed = false;

  try {
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(jobId) || !uuidPattern.test(userId) || !uuidPattern.test(requestId)) {
      throw new Error("image_job_identity_invalid");
    }
    if (String(job.model || "") !== MODEL || String(job.aspect_ratio || "") !== "1:1" ||
        String(job.resolution || "") !== "1K" || !String(job.prompt || "").trim() ||
        String(job.prompt).length > 2048) {
      throw new Error("unsupported_image_job_configuration");
    }
    const reservationKey = jobId + ":attempt:" + String(job.attempt_count || 1) + ":flux1-schnell";
    const quota = await reserveCloudflareAi(db, {
      reservationKey,
      operation: "image_generation_flux_schnell",
      model: MODEL,
      estimatedNeurons: estimateFlux1SchnellNeurons(1024, 1024, 4),
    });
    if (!quota.ok) {
      const error = new Error(quota.code);
      (error as Error & { retryable?: boolean }).retryable = quota.code === "cloudflare_analytics_stale";
      throw error;
    }

    let actualNeurons: number | null = null;
    let accountingSource = "conservative_reservation_after_provider_error";
    let output: { bytes: Uint8Array; mime: string; extension: string } | null = null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const response = await fetch(
        "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/ai/run/" + MODEL,
        {
          method: "POST",
          headers: { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: String(job.prompt || ""), steps: 4 }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        const error = new Error("image_provider_http_" + response.status);
        (error as Error & { retryable?: boolean }).retryable =
          response.status === 408 || response.status === 429 || response.status >= 500;
        throw error;
      }
      const payload = await response.json();
      actualNeurons = reportedCloudflareNeurons(response, payload);
      accountingSource = actualNeurons === null
        ? "conservative_reservation_missing_provider_neuron_metadata"
        : "cloudflare_provider_neuron_metadata";
      const encoded = payload?.result?.image ?? payload?.image;
      if (typeof encoded !== "string" || !encoded) throw new Error("image_provider_output_missing");
      output = decodeImage(encoded);
    } finally {
      clearTimeout(timeout);
      await settleCloudflareAi(db, quota.reservation.reservation_id, actualNeurons, accountingSource);
    }

    if (!output) throw new Error("image_provider_output_missing");
    storagePath = userId + "/" + requestId + "-" + workerId + "." + output.extension;
    uploadAttempted = true;
    const { error: uploadError } = await db.storage.from(BUCKET).upload(storagePath, output.bytes, {
      contentType: output.mime,
      upsert: false,
      cacheControl: "3600",
    });
    if (uploadError) {
      const error = new Error("image_storage_upload_" + uploadError.name);
      (error as Error & { retryable?: boolean }).retryable = true;
      throw error;
    }

    const { data: finalized, error: completeError } = await db.rpc("armex_complete_image_job", {
      p_job_id: jobId,
      p_worker_id: workerId,
      p_storage_path: storagePath,
      p_mime_type: output.mime,
      p_actual_cost_usd: null,
    });
    if (completeError || finalized !== true) {
      const { data: observed } = await db.from("armex_image_generations")
        .select("status,storage_path").eq("id", jobId).maybeSingle();
      if (observed?.status !== "completed" || observed?.storage_path !== storagePath) {
        throw new Error("image_generation_finalize_" + (completeError?.code || "lease_lost"));
      }
    }
    completed = true;
    return { worked: true, status: "completed", job_id: jobId, mime_type: output.mime, output_bytes: output.bytes.length };
  } catch (error) {
    const code = error instanceof Error ? error.message.slice(0, 80) : "image_generation_worker_error";
    const retryable = (error as Error & { retryable?: boolean })?.retryable === true ||
      /timeout|network|fetch failed|storage_upload|quota_settle|quota_reserve|429|500|502|503/i.test(code);
    if (uploadAttempted && storagePath && !completed) {
      const { data: observed } = await db.from("armex_image_generations")
        .select("status,storage_path").eq("id", jobId).maybeSingle();
      if (observed?.status !== "completed" || observed?.storage_path !== storagePath) {
        await db.storage.from(BUCKET).remove([storagePath]).catch(() => {});
      } else {
        completed = true;
      }
    }
    if (!completed) {
      const { error: failError } = await db.rpc("armex_fail_image_job", {
        p_job_id: jobId,
        p_worker_id: workerId,
        p_error_code: code,
        p_retryable: retryable,
      });
      if (failError) console.error("Image generation failure state could not be saved", { job_id: jobId, code: failError.code });
    }
    console.error("Image generation job failed", { job_id: jobId, code, retryable });
    return { worked: true, status: completed ? "completed" : retryable ? "retry_scheduled" : "failed", job_id: jobId, error: code };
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
    if (!/^[0-9a-f]{16,64}$/i.test(accountId) || apiToken.length < 20 || apiToken.length > 512) {
      return json({ success: false, error: "worker_credentials_missing" }, 503);
    }
    const result = await processOne(db, accountId, apiToken);
    return result.worked ? json({ success: true, ...result }) : new Response(null, { status: 204 });
  } catch (error) {
    console.error("Image generation worker invocation failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    return json({ success: false, error: "worker_failed" }, 500);
  }
});
