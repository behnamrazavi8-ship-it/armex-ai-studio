import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { fetchPinnedHttps } from "./pinned-http.ts";
import { isTransientOutputDownloadFailure } from "./retry-policy.mjs";
import { fetchAndStoreVerifiedMp4, safeOutputUrl } from "./output-transfer.mjs";

const BASE = "https://api.appalpha.ir/v1";
const BUCKET = "lokal-chat-media";
const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;
const workerId = crypto.randomUUID();
type WorkerDb = SupabaseClient<any, "public", "public", any, any>;

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing worker configuration: " + name);
  return value;
}
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function parseOutputHosts(raw: string): Set<string> {
  const hosts = raw.split(",").map((item) => item.trim().toLowerCase().replace(/\.$/, "")).filter(Boolean);
  if (!hosts.length || hosts.some((host) =>
    host.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)
  )) {
    throw new Error("invalid_alpha_output_host_allowlist");
  }
  return new Set(hosts);
}

async function providerFetchJson(path: string, apiKey: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(BASE + path, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + apiKey,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
    // Keep the deadline active through body consumption, not just until headers arrive.
    let payload: any = {};
    try {
      payload = await response.json();
    } catch {
      if (controller.signal.aborted) {
        throw new Error("alpha_response_body_timeout");
      }
      // Preserve the caller's existing handling for malformed/empty JSON bodies.
    }
    return { response, payload };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchProviderOutput(raw: unknown, allowedHosts: Set<string>): Promise<Response> {
  let url = safeOutputUrl(raw, allowedHosts);
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetchPinnedHttps(url);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) throw new Error("provider_output_redirect_missing_location");
    url = safeOutputUrl(new URL(location, url).toString(), allowedHosts);
  }
  throw new Error("provider_output_redirect_limit");
}

async function markFailed(db: WorkerDb, jobId: string, code: string) {
  const { error } = await db.rpc("armex_fail_video_job", {
    p_job_id: jobId, p_worker_id: workerId, p_error_code: code.slice(0, 80),
  });
  if (error) throw new Error("VIDEO_FAIL_RPC_" + error.code);
}

async function processOne(db: WorkerDb, apiKey: string, allowedOutputHosts: Set<string>) {
  const { data: job, error: claimError } = await db.rpc("armex_claim_video_job", { p_worker_id: workerId });
  if (claimError) throw new Error("VIDEO_CLAIM_FAILED_" + claimError.code);
  if (!job) return { worked: false };

  const jobId = String(job.id);
  if (job.status === "submitting") {
    // Distinguish local preparation failures from an ambiguous provider POST.
    // Only a request that may have reached Alpha must remain submission_unknown.
    let postAttempted = false;
    try {
      const { data: signed, error: signError } = await db.storage.from(BUCKET)
        .createSignedUrl(String(job.input_storage_path), 3600);
      if (signError || !signed?.signedUrl) throw new Error("input_signing_failed");
      postAttempted = true;
      const { response, payload } = await providerFetchJson("/generations", apiKey, {
        method: "POST",
        body: JSON.stringify({
          model: "video-wan22",
          image: signed.signedUrl,
          prompt: String(job.prompt),
          cinematic: job.cinematic !== false,
        }),
      });
      if (!response.ok) {
        if (response.status >= 500 || response.status === 408 || response.status === 429) {
          await db.rpc("armex_video_submission_unknown", { p_job_id: jobId, p_worker_id: workerId });
          return { worked: true, status: "submission_unknown", http_status: response.status };
        }
        await markFailed(db, jobId, String(payload?.error?.code || "alpha_rejected_" + response.status));
        return { worked: true, status: "failed" };
      }
      if (payload?.error || typeof payload?.id !== "string" || !payload.id) {
        await db.rpc("armex_video_submission_unknown", { p_job_id: jobId, p_worker_id: workerId });
        return { worked: true, status: "submission_unknown" };
      }
      const { data: accepted, error: saveError } = await db.rpc("armex_video_submission_result", {
        p_job_id: jobId,
        p_worker_id: workerId,
        p_alpha_id: payload.id,
        p_cost_toman: Number.isSafeInteger(Number(payload.cost_toman)) && Number(payload.cost_toman) > 0 ? Number(payload.cost_toman) : 5000,
      });
      if (saveError || accepted !== true) {
        // Provider accepted the generation; never submit it a second time.
        await db.rpc("armex_video_submission_unknown", { p_job_id: jobId, p_worker_id: workerId });
        return { worked: true, status: "submission_unknown" };
      }
      return { worked: true, status: "processing", alpha_id: payload.id };
    } catch (error) {
      if (!postAttempted) {
        // No provider request was started, so this is a definite local failure.
        await markFailed(db, jobId, "input_signing_failed");
        console.error("Alpha input preparation failed before submission", {
          jobId, error: String(error).slice(0, 100),
        });
        return { worked: true, status: "failed" };
      }
      // Once POST starts, a timeout or transport error is ambiguous: Alpha may
      // have accepted and charged it. Never retry automatically.
      await db.rpc("armex_video_submission_unknown", { p_job_id: jobId, p_worker_id: workerId });
      console.error("Alpha submit outcome is unknown", { jobId, error: String(error).slice(0, 100) });
      return { worked: true, status: "submission_unknown" };
    }
  }

  if (job.status !== "processing" || typeof job.alpha_generation_id !== "string") {
    await markFailed(db, jobId, "invalid_worker_state");
    return { worked: true, status: "failed" };
  }

  if (Date.now() > new Date(String(job.expires_at)).getTime()) {
    await markFailed(db, jobId, "provider_timeout");
    return { worked: true, status: "failed" };
  }

  const alphaId = String(job.alpha_generation_id);
  let statusResponse: Response;
  let statusData: any;
  try {
    ({ response: statusResponse, payload: statusData } = await providerFetchJson("/generations/" + encodeURIComponent(alphaId), apiKey));
  } catch (error) {
    await db.rpc("armex_video_update_progress", {
      p_job_id: jobId, p_worker_id: workerId, p_status: "processing", p_percent: null,
    });
    return { worked: true, status: "processing", transient_error: String(error).slice(0, 80) };
  }
  if (!statusResponse.ok) {
    await db.rpc("armex_video_update_progress", {
      p_job_id: jobId, p_worker_id: workerId, p_status: "processing", p_percent: null,
    });
    return { worked: true, status: "processing", provider_http_status: statusResponse.status };
  }

  const providerStatus = String(statusData?.status || "processing").toLowerCase();
  if (providerStatus === "failed" || providerStatus === "error") {
    await markFailed(db, jobId, String(statusData?.error?.code || "alpha_generation_failed"));
    return { worked: true, status: "failed" };
  }

  if (providerStatus !== "ready") {
    let percent: number | null = null;
    try {
      const { response: progressResponse, payload: progressData } = await providerFetchJson("/generations/" + encodeURIComponent(alphaId) + "/progress", apiKey);
      const value = Number(progressData?.percent ?? progressData?.progress?.percent);
      if (progressResponse.ok && Number.isInteger(value) && value >= 0 && value <= 99) percent = value;
    } catch { /* Progress is optional; never fabricate a percentage. */ }
    await db.rpc("armex_video_update_progress", {
      p_job_id: jobId, p_worker_id: workerId, p_status: providerStatus, p_percent: percent,
    });
    return { worked: true, status: "processing", progress_percent: percent };
  }

  let outputPath = "";
  let finishAttempted = false;
  const updateDownloadProgress = async (stage: string | null, percent: number | null) => {
    const { error } = await db.rpc("armex_video_update_download_progress", {
      p_job_id: jobId,
      p_worker_id: workerId,
      p_stage: stage,
      p_percent: percent,
    });
    if (error) console.warn("Alpha download progress update skipped", { jobId, code: error.code });
  };
  try {
    outputPath = String(job.user_id) + "/video/" + jobId + ".mp4";
    await updateDownloadProgress("downloading", null);
    let lastProgressPercent = -1;
    let lastProgressAt = 0;
    const transfer = await fetchAndStoreVerifiedMp4({
      rawUrl: statusData?.output?.url,
      allowedHosts: allowedOutputHosts,
      fetchOutput: fetchProviderOutput,
      storage: db.storage,
      bucket: BUCKET,
      storagePath: outputPath,
      maxBytes: MAX_OUTPUT_BYTES,
      onProgress: async (receivedBytes: number, totalBytes: number) => {
        const now = Date.now();
        if (totalBytes > 0) {
          const percent = Math.max(0, Math.min(99, Math.floor(receivedBytes / totalBytes * 100)));
          if (percent > lastProgressPercent && (percent === 99 || now - lastProgressAt >= 750)) {
            lastProgressPercent = percent;
            lastProgressAt = now;
            await updateDownloadProgress("downloading", percent);
          }
        } else if (now - lastProgressAt >= 1500) {
          lastProgressAt = now;
          await updateDownloadProgress("downloading", null);
        }
      },
      onStage: async (stage: string) => {
        await updateDownloadProgress(stage, stage === "saving" ? 100 : null);
      },
    });
    const { bytes: sizeBytes, sha256 } = transfer;
    finishAttempted = true;
    const { data: completed, error: finishError } = await db.rpc("armex_finish_video_job", {
      p_job_id: jobId, p_worker_id: workerId, p_storage_path: outputPath,
      p_size_bytes: sizeBytes, p_sha256: sha256,
    });
    if (!finishError && completed === true) {
      return { worked: true, status: "completed", bytes: sizeBytes };
    }

    // The RPC may have committed even if its response was lost. Reconcile before
    // deleting the object or refunding credits.
    const { data: reconciled, error: reconcileError } = await db.from("armex_video_generations")
      .select("status,output_storage_path")
      .eq("id", jobId)
      .maybeSingle();
    if (!reconcileError && reconciled?.status === "completed" &&
        reconciled.output_storage_path === outputPath) {
      return { worked: true, status: "completed", bytes: sizeBytes, reconciled: true };
    }
    console.error("Alpha video finalization needs reconciliation", {
      jobId, rpcError: finishError?.code || null,
      reconcileError: reconcileError?.code || null,
      observedStatus: reconciled?.status || null,
    });
    return { worked: true, status: "finalization_unknown" };
  } catch (error) {
    if (finishAttempted) {
      // Keep the object: the DB transaction may already have committed.
      console.error("Alpha video finalization outcome is unknown", {
        jobId, error: String(error).slice(0, 100),
      });
      return { worked: true, status: "finalization_unknown" };
    }
    if (outputPath) await db.storage.from(BUCKET).remove([outputPath]);
    const errorCode = String(error instanceof Error ? error.message : "video_output_invalid");
    if (isTransientOutputDownloadFailure(error)) {
      await updateDownloadProgress(null, null);
      const { data: retryState, error: retryError } = await db.rpc("armex_retry_video_download", {
        p_job_id: jobId,
        p_worker_id: workerId,
        p_error_code: errorCode.slice(0, 80),
      });
      if (retryError) throw new Error("VIDEO_DOWNLOAD_RETRY_RPC_" + retryError.code);
      if (retryState === "retry_scheduled") {
        return { worked: true, status: "download_retry_scheduled", error: errorCode.slice(0, 80) };
      }
      if (retryState === "failed") {
        return { worked: true, status: "failed", error: errorCode.slice(0, 80) };
      }
      return { worked: true, status: "download_retry_not_applied" };
    }
    await markFailed(db, jobId, errorCode);
    return { worked: true, status: "failed" };
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ success: false, error: "method_not_allowed" }, 405);
  const expected = required("ALPHA_VIDEO_WORKER_SECRET");
  const supplied = request.headers.get("x-worker-secret") || "";
  if (!supplied || supplied !== expected) return json({ success: false, error: "unauthorized" }, 401);

  try {
    const db = createClient(required("SUPABASE_URL"), required("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const allowedOutputHosts = parseOutputHosts(required("ALPHA_OUTPUT_HOSTS"));
    const result = await processOne(db, required("ALPHA_API_KEY"), allowedOutputHosts);
    return result.worked ? json({ success: true, ...result }, 200) : new Response(null, { status: 204 });
  } catch (error) {
    console.error("Alpha video worker failed", String(error).slice(0, 200));
    return json({ success: false, error: "worker_failed" }, 500);
  }
});
