import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://platform.zharf.ai/v1";
const BUCKET = "lokal-zharf-videos";
const MAX_BYTES = 50 * 1024 * 1024;
const token = crypto.randomUUID();

function required(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing worker configuration: " + name);
  return value;
}
function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
function safeCode(value: unknown) {
  return typeof value === "string" ? value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80) : "provider_error";
}
function safeProviderMessage(value: unknown) {
  if (typeof value !== "string") return "";
  return value.replace(/https?:\\/\\/\\S+/gi, "[link]")
    .replace(/Bearer\\s+\\S+/gi, "Bearer [redacted]")
    .replace(/(api[_-]?key|token|secret)\\s*[:=]\\s*[^,\\s]+/gi, "$1=[redacted]")
    .replace(/[\\r\\n\\t]+/g, " ").slice(0, 240);
}
function hasVideoSignature(bytes: Uint8Array, mime: string) {
  if (mime === "video/mp4") {
    return bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
  }
  if (mime === "video/webm") {
    return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 &&
      bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  return false;
}
async function providerFetch(apiKey: string, path: string, init: RequestInit = {}) {
  return await fetch(BASE + path, {
    ...init,
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json", ...(init.headers || {}) },
    signal: init.signal || AbortSignal.timeout(20000),
  });
}
async function release(db: any, id: string, code?: string) {
  const { error } = await db.rpc("armex_release_zharf_video_job", {
    p_job_id: id, p_worker_token: token, p_retry: true, p_error_code: code || null,
  });
  if (error) throw new Error("ZHARF_RELEASE_" + error.code);
}
async function cleanupInput(db: any, job: any) {
  const path = job?.parameters?.input_video_path;
  if (typeof path === "string" && path.startsWith(String(job.user_id) + "/input/") && path.endsWith(".mp4")) {
    await db.storage.from(BUCKET).remove([path]);
  }
}
async function setProgress(db: any, job: any, stage: string, percent?: number) {
  const parameters = job?.parameters && typeof job.parameters === "object" && !Array.isArray(job.parameters)
    ? { ...job.parameters } : {};
  parameters._lokal_progress_stage = stage;
  if (Number.isFinite(percent)) parameters._lokal_progress_percent = Math.max(0, Math.min(99, Math.floor(Number(percent))));
  else if (stage !== "downloading") delete parameters._lokal_progress_percent;
  const { error } = await db.from("armex_zharf_video_jobs")
    .update({ parameters, updated_at: new Date().toISOString() })
    .eq("id", job.id).eq("worker_lease_token", token);
  if (error) console.warn("Zharf progress stage update deferred", { jobId: job.id, code: error.code });
}
async function failAndRefund(db: any, id: string, status: "failed" | "canceled" | "expired", code: string) {
  const { data, error } = await db.rpc("armex_fail_zharf_video_job", {
    p_job_id: id, p_terminal_status: status, p_error_code: code,
  });
  if (error) throw new Error("ZHARF_REFUND_" + error.code);
  if (data !== true) {
    const { data: row, error: readError } = await db.from("armex_zharf_video_jobs").select("status").eq("id", id).maybeSingle();
    if (readError || !["failed", "canceled", "expired", "completed"].includes(String(row?.status))) {
      throw new Error("ZHARF_TERMINAL_STATE_UNCONFIRMED");
    }
  }
}
async function processOne(db: any, apiKey: string) {
  const { data, error } = await db.rpc("armex_claim_zharf_video_job", { p_worker_token: token });
  if (error) throw new Error("ZHARF_CLAIM_" + error.code);
  const job = Array.isArray(data) ? data[0] : data;
  if (!job) return { worked: false };
  const id = String(job.id);
  const providerId = String(job.provider_job_id || "");
  try {
    await setProgress(db, job, "provider_check");
    if (job.error_code === "provider_cost_exceeds_accepted_quote") {
      await providerFetch(apiKey, "/video/generations/" + encodeURIComponent(providerId), {
        method: "DELETE", signal: AbortSignal.timeout(12000),
      }).catch(() => null);
    }
    const statusResponse = await providerFetch(apiKey, "/video/generations/" + encodeURIComponent(providerId), {
      method: "GET", signal: AbortSignal.timeout(15000),
    });
    if (!statusResponse.ok) {
      await release(db, id, "provider_status_http_" + statusResponse.status);
      return { worked: true, status: "retry_scheduled" };
    }
    const payload = await statusResponse.json();
    const provider = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const status = String(provider?.status || "unknown").toLowerCase();
    if (["failed", "error", "canceled", "cancelled", "expired"].includes(status)) {
      const terminal: "failed" | "canceled" | "expired" = status === "cancelled" || status === "canceled" ? "canceled" : status === "expired" ? "expired" : "failed";
      const providerError = provider?.error && typeof provider.error === "object" ? provider.error : provider;
      const providerCode = safeCode(providerError?.code || provider?.error_code || terminal);
      const providerMessage = safeProviderMessage(providerError?.message || provider?.message || provider?.detail);
      const terminalCode = job.error_code === "provider_cost_exceeds_accepted_quote"
        ? "provider_cost_exceeds_accepted_quote" : "provider_" + providerCode;
      if (providerMessage || providerCode !== terminal) {
        const parameters = job?.parameters && typeof job.parameters === "object" && !Array.isArray(job.parameters)
          ? { ...job.parameters } : {};
        if (providerMessage) parameters._lokal_provider_error_message = providerMessage;
        if (providerCode !== terminal) parameters._lokal_provider_error_code = providerCode;
        const { error: diagnosticError } = await db.from("armex_zharf_video_jobs")
          .update({ parameters, updated_at: new Date().toISOString() })
          .eq("id", id).eq("worker_lease_token", token);
        if (diagnosticError) console.warn("Zharf provider failure details could not be saved", { jobId: id, code: diagnosticError.code || "unknown" });
      }
      await failAndRefund(db, id, terminal, terminalCode);
      await cleanupInput(db, job);
      return { worked: true, status: terminal, refunded: true };
    }
    if (status !== "succeeded") {
      await setProgress(db, job, "provider_processing");
      await release(db, id);
      return { worked: true, status: "processing" };
    }
    await setProgress(db, job, "provider_ready");
    const cost = Number(provider?.usage?.cost_zharf);
    if (!Number.isFinite(cost) || cost < 0) {
      await release(db, id, "provider_final_cost_not_ready");
      return { worked: true, status: "retry_scheduled" };
    }
    await setProgress(db, job, "downloading");
    const content = await providerFetch(apiKey, "/video/generations/" + encodeURIComponent(providerId) + "/content/0", {
      method: "GET", redirect: "follow", signal: AbortSignal.timeout(55000),
    });
    if (!content.ok) {
      const raw = await content.text().catch(() => "");
      let details: any = {};
      try { details = JSON.parse(raw.slice(0, 2048)); } catch {}
      const error = details?.error || details?.data?.error || details;
      const code = safeCode(error?.code || error?.type || "download_http_" + content.status);
      // A generic 404 can be a transient provider artifact-availability race.
      // Only an explicit provider file_expired code is terminal.
      if (code.toLowerCase() === "file_expired") {
        await failAndRefund(db, id, "failed", "provider_file_expired");
        await cleanupInput(db, job);
        return { worked: true, status: "failed", refunded: true, error: "provider_file_expired" };
      }
      await release(db, id, "download_http_" + content.status + "_" + code);
      return { worked: true, status: "retry_scheduled" };
    }
    const mime = (content.headers.get("content-type") || "").split(";")[0].toLowerCase();
    if (!["video/mp4", "video/webm"].includes(mime)) {
      await failAndRefund(db, id, "failed", "provider_video_mime_invalid");
      await cleanupInput(db, job);
      return { worked: true, status: "failed", refunded: true };
    }
    const declaredLength = Number(content.headers.get("content-length") || 0);
    if (declaredLength > MAX_BYTES) {
      await failAndRefund(db, id, "failed", "provider_video_size_invalid");
      await cleanupInput(db, job);
      return { worked: true, status: "failed", refunded: true };
    }
    let bytes: Uint8Array;
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;
    const totalBytes = Number(content.headers.get("content-length") || 0);
    if (content.body) {
      const reader = content.body.getReader();
      let lastReported = -1;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        receivedBytes += value.byteLength;
        if (receivedBytes > MAX_BYTES) {
          await reader.cancel().catch(() => undefined);
          await failAndRefund(db, id, "failed", "provider_video_size_invalid");
          await cleanupInput(db, job);
          return { worked: true, status: "failed", refunded: true };
        }
        chunks.push(value);
        if (totalBytes > 0) {
          const percent = Math.min(99, Math.floor(receivedBytes / totalBytes * 100));
          if (percent >= lastReported + 5) {
            lastReported = percent;
            await setProgress(db, job, "downloading", percent);
          }
        }
      }
      bytes = new Uint8Array(receivedBytes);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    } else {
      bytes = new Uint8Array(await content.arrayBuffer());
      receivedBytes = bytes.byteLength;
      if (totalBytes > 0) await setProgress(db, job, "downloading", Math.min(99, receivedBytes / totalBytes * 100));
    }
    if (!bytes.length || bytes.length > MAX_BYTES) {
      await failAndRefund(db, id, "failed", "provider_video_size_invalid");
      await cleanupInput(db, job);
      return { worked: true, status: "failed", refunded: true };
    }
    if (!hasVideoSignature(bytes, mime)) {
      await failAndRefund(db, id, "failed", "provider_video_signature_invalid");
      await cleanupInput(db, job);
      return { worked: true, status: "failed", refunded: true };
    }
    await setProgress(db, job, "saving");
    const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime });
    const ext = mime === "video/webm" ? "webm" : "mp4";
    const path = String(job.user_id) + "/" + id + "." + ext;
    const { error: uploadError } = await db.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: true });
    if (uploadError) {
      await release(db, id, "private_video_storage_failed");
      return { worked: true, status: "retry_scheduled" };
    }
    await setProgress(db, job, "finalizing");
    const { data: settled, error: settleError } = await db.rpc("armex_settle_zharf_video_job", {
      p_job_id: id, p_provider_cost_zharf: cost, p_storage_path: path, p_mime_type: mime,
    });
    if (settleError || !settled?.success) {
      if (settled?.code === "billing_review") {
        await db.rpc("armex_release_zharf_video_job", { p_job_id: id, p_worker_token: token, p_retry: false, p_error_code: "billing_review" });
        return { worked: true, status: "billing_review" };
      }
      await release(db, id, "video_settlement_failed");
      return { worked: true, status: "retry_scheduled" };
    }
    await db.storage.from(BUCKET).remove([String(job.user_id) + "/input/" + id + ".mp4"]);
    return { worked: true, status: "completed", final_cost_toman: settled.final_cost_toman };
  } catch (error) {
    await release(db, id, error instanceof Error ? error.message : "worker_error");
    throw error;
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ success: false, error: "method_not_allowed" }, 405);
  const expected = required("ALPHA_VIDEO_WORKER_SECRET");
  if (!expected || request.headers.get("x-worker-secret") !== expected) return json({ success: false, error: "unauthorized" }, 401);
  try {
    const db = createClient(required("SUPABASE_URL"), required("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await processOne(db, required("ZHARF_API_KEY"));
    return result.worked ? json({ success: true, ...result }) : new Response(null, { status: 204 });
  } catch (error) {
    console.error("Zharf background worker failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    return json({ success: false, error: "worker_failed" }, 500);
  }
});
