import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { fetchPinnedHttps } from "./pinned-http.ts";
import { isTransientOutputDownloadFailure } from "./retry-policy.mjs";
import { fetchAndStoreVerifiedMp4, fetchProviderOutput } from "./output-transfer.mjs";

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

async function markFailed(db: WorkerDb, jobId: string, code: string) {
  const { error } = await db.rpc("armex_fail_video_job", {
    p_job_id: jobId, p_worker_id: workerId, p_error_code: code.slice(0, 80),
  });
  if (error) throw new Error("VIDEO_FAIL_RPC_" + error.code);
}


function alphaTime(value: unknown): number | null {
  const parsed = typeof value === "number"
    ? (value < 10_000_000_000 ? value * 1000 : value)
    : Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function alphaPromptSimilarity(left: unknown, right: unknown): number {
  const tokens = (value: unknown) => new Set(
    String(value ?? "").normalize("NFKC").toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter((part) => part.length > 1)
  );
  const a = tokens(left);
  const b = tokens(right);
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap++;
  return overlap / Math.max(a.size, b.size);
}

async function recoverUnknownSubmissions(db: WorkerDb, apiKey: string) {

  // A prior worker version rejected Alpha's mislabeled MP4 Content-Type and
  // marked these already-generated jobs failed/refunded. Resume only this
  // exact transport-validation failure; never debit or refund credits here.
  const { data: failedJobs, error: failedLookupError } = await db.from("armex_video_generations")
    .select("id,alpha_generation_id")
    .eq("model", "video-wan22")
    .eq("status", "failed")
    .eq("error_code", "invalid_video_output_content_type")
    .not("alpha_generation_id", "is", null)
    .order("created_at", { ascending: true })
    .limit(10);
  if (!failedLookupError && failedJobs?.length) {
    for (const failedJob of failedJobs) {
      const alphaId = String(failedJob.alpha_generation_id || "");
      if (!alphaId) continue;
      try {
        const detailResponse = await providerFetchJson(
          "/generations/" + encodeURIComponent(alphaId), apiKey,
        );
        if (!detailResponse.response.ok) continue;
        const root = detailResponse.payload && typeof detailResponse.payload === "object"
          ? detailResponse.payload : {};
        const detail = root.data && typeof root.data === "object" ? root.data
          : root.generation && typeof root.generation === "object" ? root.generation : root;
        const outputUrl = typeof detail.output?.url === "string" ? detail.output.url : "";
        if (detail.id !== alphaId || detail.model !== "video-wan22" ||
            !["ready", "completed"].includes(String(detail.status || "").toLowerCase()) ||
            !outputUrl.startsWith("https://")) continue;
        const now = new Date();
        const { data: restored, error: restoreError } = await db.from("armex_video_generations")
          .update({
            status: "processing",
            provider_status: "ready",
            next_poll_at: now.toISOString(),
            expires_at: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
            error_code: null,
            completed_at: null,
            download_stage: null,
            download_progress_percent: null,
            locked_by: null,
            lease_expires_at: null,
            updated_at: now.toISOString(),
          })
          .eq("id", failedJob.id)
          .eq("status", "failed")
          .eq("error_code", "invalid_video_output_content_type")
          .eq("alpha_generation_id", alphaId)
          .select("id")
          .maybeSingle();
        if (!restoreError && restored?.id) {
          console.info("Resumed existing Alpha video after MP4 content-type validation fix", {
            jobId: failedJob.id, alphaId,
          });
        }
      } catch (error) {
        console.warn("Could not resume prior MP4 content-type failure", {
          jobId: failedJob.id, code: String(error).slice(0, 80),
        });
      }
    }
  }

  const { data: jobs, error: jobsError } = await db.from("armex_video_generations")
    .select("id,prompt,model,created_at,status,alpha_generation_id")
    .eq("model", "video-wan22")
    .eq("status", "submission_unknown")
    .is("alpha_generation_id", null)
    .order("created_at", { ascending: true })
    .limit(20);
  if (jobsError || !jobs?.length) return { recovered: 0 };

  let payload: any;
  try {
    const listed = await providerFetchJson("/generations", apiKey);
    if (!listed.response.ok) return { recovered: 0 };
    payload = listed.payload;
  } catch (error) {
    console.warn("Alpha unknown-submission lookup unavailable", {
      code: String(error).slice(0, 80),
    });
    return { recovered: 0 };
  }

  const root = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  const rows = Array.isArray(payload) ? payload
    : Array.isArray(root?.generations) ? root.generations
    : Array.isArray(root?.data) ? root.data
    : Array.isArray(root?.items) ? root.items
    : Array.isArray(root?.requests) ? root.requests : [];
  const generations = rows.filter((row: any) =>
    row && typeof row.id === "string" &&
    row.model === "video-wan22" &&
    ["ready", "completed"].includes(String(row.status ?? "").toLowerCase()) &&
    alphaTime(row.created_at) !== null
  );
  const rankedByJob = jobs.map((job: any) => {
    const localTime = alphaTime(job.created_at);
    if (localTime === null) return [];
    return generations.map((generation: any) => ({
      generation,
      delta: Math.abs(alphaTime(generation.created_at)! - localTime) / 1000,
      similarity: alphaPromptSimilarity(job.prompt, generation.prompt),
    })).filter((candidate: any) => candidate.delta <= 480)
      .sort((a: any, b: any) => a.delta - b.delta || b.similarity - a.similarity);
  });

  const candidateJobs = new Map<string, { index: number; delta: number; similarity: number }[]>();
  rankedByJob.forEach((ranked: any[], index: number) => {
    for (const candidate of ranked) {
      const entries = candidateJobs.get(candidate.generation.id) ?? [];
      entries.push({ index, delta: candidate.delta, similarity: candidate.similarity });
      candidateJobs.set(candidate.generation.id, entries);
    }
  });

  const matches: { job: any; generation: any; delta: number }[] = [];
  for (let index = 0; index < jobs.length; index++) {
    const ranked = rankedByJob[index];
    const first = ranked?.[0];
    if (!first) continue;
    if (ranked[1] && ranked[1].delta - first.delta < 120) continue;
    // Prompt similarity is useful when available. For translated/compiled prompts,
    // a very close (<3 min), mutually unique timestamp match is sufficient.
    if (first.similarity < 0.2 && first.delta > 180) continue;
    const reverse = (candidateJobs.get(first.generation.id) ?? [])
      .sort((a, b) => a.delta - b.delta || b.similarity - a.similarity);
    if (!reverse.length || reverse[0].index !== index) continue;
    if (reverse[1] && reverse[1].delta - reverse[0].delta < 120) continue;
    matches.push({ job: jobs[index], generation: first.generation, delta: first.delta });
  }

  let recovered = 0;
  for (const match of matches) {
    let detailPayload: any;
    try {
      const detail = await providerFetchJson(
        "/generations/" + encodeURIComponent(match.generation.id), apiKey,
      );
      if (!detail.response.ok) continue;
      detailPayload = detail.payload;
    } catch { continue; }
    const detailRoot = detailPayload && typeof detailPayload === "object" &&
      !Array.isArray(detailPayload) ? detailPayload : {};
    const detail = detailRoot.data && typeof detailRoot.data === "object"
      ? detailRoot.data : detailRoot.generation && typeof detailRoot.generation === "object"
      ? detailRoot.generation : detailRoot;
    const output = detail.output && typeof detail.output === "object" ? detail.output : null;
    const outputUrl = typeof output?.url === "string" ? output.url : "";
    if (detail.id !== match.generation.id ||
        detail.model !== "video-wan22" ||
        !["ready", "completed"].includes(String(detail.status ?? "").toLowerCase()) ||
        !outputUrl.startsWith("https://")) continue;

    const now = new Date();
    const { data: updated, error: updateError } = await db.from("armex_video_generations")
      .update({
        status: "processing",
        alpha_generation_id: match.generation.id,
        provider_status: "ready",
        next_poll_at: now.toISOString(),
        expires_at: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
        error_code: null,
        locked_by: null,
        lease_expires_at: null,
        updated_at: now.toISOString(),
      })
      .eq("id", match.job.id)
      .eq("status", "submission_unknown")
      .is("alpha_generation_id", null)
      .select("id")
      .maybeSingle();
    if (updateError) {
      console.error("Alpha accepted job recovery update failed", {
        jobId: match.job.id, code: updateError.code,
      });
      continue;
    }
    if (updated?.id) {
      recovered++;
      console.info("Recovered accepted Alpha Wan 2.2 job for MP4 download", {
        jobId: match.job.id, alphaId: match.generation.id,
        timestampDeltaSeconds: Math.round(match.delta),
      });
    }
  }
  return { recovered };
}

async function processOne(db: WorkerDb, apiKey: string, allowedOutputHosts: Set<string>) {
  await recoverUnknownSubmissions(db, apiKey);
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
    const rawOutputUrl = typeof statusData?.output?.url === "string" ? statusData.output.url : "";
    try {
      const outputTarget = new URL(rawOutputUrl);
      console.info("Alpha video output target", {
        host: outputTarget.hostname,
        path: outputTarget.pathname.slice(0, 180),
        queryKeys: [...outputTarget.searchParams.keys()].slice(0, 12),
        outputType: statusData?.output?.type || null,
      });
    } catch {
      console.warn("Alpha video output URL is missing or invalid");
    }
    const transfer = await fetchAndStoreVerifiedMp4({
      rawUrl: rawOutputUrl,
      allowedHosts: allowedOutputHosts,
      fetchOutput: (url: string, hosts: Set<string>) => fetchProviderOutput(
        url, hosts, (targetUrl: string) => {
          const targetHost = new URL(targetUrl).hostname;
          const alphaHost = targetHost === "appalpha.ir" || targetHost.endsWith(".appalpha.ir");
          console.info("Alpha video output redirect target", { host: targetHost, alphaHost });
          return fetchPinnedHttps(targetUrl, "Bearer " + apiKey);
        },
      ),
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
  if (Deno.env.get("ALPHA_VIDEO_WORKER_ENABLED")?.trim().toLowerCase() !== "true") {
    return new Response(null, { status: 204 });
  }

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
