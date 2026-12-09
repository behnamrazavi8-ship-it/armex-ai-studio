const BANANA_BASE = "https://api.bananaai.ir/api/v1";
const T2V_MODELS = new Set([
  "seedance-2-mini",
  "seedance-2",
  "seedance-2-5",
  "seedance-2-5-flash",
  "seedance-2-fast",
  "grok-imagine-video",
  "kling-v3-turbo",
  "kling-4",
  "kling-4-flash",
  "veo-3.1",
  "flux-3-video",
  "gemini-omni-1-2",
  "minimax-h3",
  "happyhorse-1-1",
  "magi-2",
]);
const V2V_MODELS = new Set(["seedance-2-5"]);

export type BananaVideoMode = "t2v" | "v2v";
export type BananaVideoRequest = {
  mode: BananaVideoMode;
  model: string;
  prompt: string;
  duration?: number;
  resolution?: string;
  aspect_ratio?: string;
  generate_audio?: boolean;
  reference_video_urls?: string[];
  reference_video_duration_seconds?: number;
};

export type BananaTask = {
  id: string;
  status: "pending" | "processing" | "completed" | "failed";
  model?: string;
  credits_reserved?: number;
  videos?: Array<{ url?: string; [key: string]: unknown }>;
  error?: unknown;
};

function providerError(status: number): Error {
  return new Error("BANANA_PROVIDER_HTTP_" + status);
}

function safeTask(payload: unknown): BananaTask {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("BANANA_INVALID_TASK_RESPONSE");
  }
  const row = payload as Record<string, unknown>;
  if (typeof row.id !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(row.id)) {
    throw new Error("BANANA_INVALID_TASK_ID");
  }
  const status = typeof row.status === "string" ? row.status.toLowerCase() : "";
  if (!["pending", "processing", "completed", "failed"].includes(status)) {
    throw new Error("BANANA_INVALID_TASK_STATUS");
  }
  const videos = Array.isArray(row.videos)
    ? row.videos.filter((item): item is Record<string, unknown> =>
      !!item && typeof item === "object" && !Array.isArray(item))
      .map((item) => ({ ...item, url: typeof item.url === "string" ? item.url : undefined }))
    : undefined;
  const credits = Number(row.credits_reserved);
  return {
    id: row.id,
    status: status as BananaTask["status"],
    model: typeof row.model === "string" ? row.model.slice(0, 80) : undefined,
    credits_reserved: Number.isFinite(credits) && credits >= 0 ? credits : undefined,
    videos,
    error: row.error,
  };
}

function validateRequest(input: BananaVideoRequest): void {
  if (!input || (input.mode !== "t2v" && input.mode !== "v2v")) {
    throw new Error("BANANA_INVALID_MODE");
  }
  if (typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 1800) {
    throw new Error("BANANA_INVALID_PROMPT");
  }
  if (input.mode === "t2v") {
    if (!T2V_MODELS.has(input.model)) throw new Error("BANANA_T2V_MODEL_NOT_ALLOWED");
    if (input.reference_video_urls?.length) throw new Error("BANANA_T2V_REFERENCE_NOT_ALLOWED");
  } else {
    if (!V2V_MODELS.has(input.model)) throw new Error("BANANA_V2V_MODEL_NOT_ALLOWED");
    if (!Array.isArray(input.reference_video_urls) || input.reference_video_urls.length !== 1) {
      throw new Error("BANANA_V2V_REQUIRES_ONE_REFERENCE_VIDEO");
    }
    const url = input.reference_video_urls[0];
    if (typeof url !== "string" || !url.startsWith("https://") || url.length > 2048) {
      throw new Error("BANANA_INVALID_REFERENCE_VIDEO_URL");
    }
    if (!Number.isFinite(input.reference_video_duration_seconds) ||
        Number(input.reference_video_duration_seconds) <= 0 ||
        Number(input.reference_video_duration_seconds) > 30) {
      throw new Error("BANANA_INVALID_REFERENCE_VIDEO_DURATION");
    }
  }
  if (input.duration !== undefined &&
      (!Number.isInteger(input.duration) || input.duration < 3 || input.duration > 30)) {
    throw new Error("BANANA_INVALID_DURATION");
  }
  if (input.resolution !== undefined && !["480p", "720p", "1080p", "4k"].includes(input.resolution)) {
    throw new Error("BANANA_INVALID_RESOLUTION");
  }
  if (input.aspect_ratio !== undefined && !["16:9", "9:16", "1:1", "auto"].includes(input.aspect_ratio)) {
    throw new Error("BANANA_INVALID_ASPECT_RATIO");
  }
}

function providerPayload(input: BananaVideoRequest): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: input.model,
    prompt: input.prompt.trim(),
  };
  if (input.duration !== undefined && input.mode === "t2v") payload.duration = input.duration;
  if (input.resolution) payload.resolution = input.resolution;
  if (input.aspect_ratio) payload.aspect_ratio = input.aspect_ratio;
  if (input.generate_audio !== undefined) payload.generate_audio = input.generate_audio;
  if (input.mode === "v2v") {
    payload.reference_video_urls = input.reference_video_urls;
    payload.reference_video_duration_seconds = input.reference_video_duration_seconds;
    // Seedance 2.5 video-edit mode determines output duration and aspect from the source.
    payload.aspect_ratio = "adaptive";
  }
  return payload;
}

async function bananaFetch(path: string, apiKey: string, init: RequestInit = {}): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(BANANA_BASE + path, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + apiKey,
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
    let payload: unknown;
    try { payload = await response.json(); }
    catch { throw new Error("BANANA_INVALID_JSON_RESPONSE"); }
    if (!response.ok) throw providerError(response.status);
    return payload;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("BANANA_PROVIDER_TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** Server-only provider call. Never pass the provider key or provider URL to a browser. */
export async function createBananaVideoTask(
  input: BananaVideoRequest,
  idempotencyKey: string,
  apiKey = Deno.env.get("BANANA_API_KEY")?.trim() || "",
): Promise<BananaTask> {
  validateRequest(input);
  if (!apiKey) throw new Error("BANANA_API_KEY_NOT_CONFIGURED");
  if (!/^[\x21-\x7e]{1,256}$/.test(idempotencyKey)) throw new Error("BANANA_INVALID_IDEMPOTENCY_KEY");
  const path = input.mode === "t2v" ? "/videos/generations" : "/videos/image-to-video";
  const payload = await bananaFetch(path, apiKey, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(providerPayload(input)),
  });
  return safeTask(payload);
}

/** Server-only task lookup; caller must verify task ownership before invoking. */
export async function getBananaVideoTask(
  taskId: string,
  apiKey = Deno.env.get("BANANA_API_KEY")?.trim() || "",
): Promise<BananaTask> {
  if (!apiKey) throw new Error("BANANA_API_KEY_NOT_CONFIGURED");
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(taskId)) throw new Error("BANANA_INVALID_TASK_ID");
  return safeTask(await bananaFetch("/tasks/" + encodeURIComponent(taskId), apiKey));
}

export const bananaVideoContract = {
  baseUrl: BANANA_BASE,
  t2vModels: [...T2V_MODELS],
  v2vModels: [...V2V_MODELS],
  validateRequest,
  providerPayload,
  safeTask,
};
