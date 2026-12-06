import { fetchPinnedHttps } from "../supabase/functions/alpha-video-worker/pinned-http.ts";

const API_BASE = "https://api.appalpha.ir/v1";
const TEST_IMAGE =
  "https://raw.githubusercontent.com/behnamrazavi8-ship-it/armex-ai-studio/feat/lokal-popcorn-visual-only/assets/lokal-ai-dashboard-human-ai.webp";
const TEST_PROMPT =
  "Create a short cinematic image-to-video shot from this human-and-AI collaboration artwork. Preserve both hands, their positions, and the glowing connection. Add only subtle light motion and a gentle camera push-in.";

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing required secret: " + name);
  return value;
}

function safeDiscoveryUrl(raw: string): URL {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    (url.port && url.port !== "443") ||
    url.username ||
    url.password ||
    !url.hostname ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname) ||
    url.hostname.includes(":")
  ) {
    throw new Error("Provider output URL rejected by discovery guard");
  }
  return url;
}

async function requestJson(path: string, apiKey: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(API_BASE + path, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + apiKey,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
    let payload: any;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Alpha returned a non-JSON response (HTTP " + response.status + ")");
    }
    return { response, payload };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const apiKey = required("ALPHA_API_KEY");
  console.log("Submitting exactly one Alpha image-to-video generation request.");
  console.log("Test input: public LOKAL AI human-and-AI artwork from this repository; no user media is sent.");

  let submitted: { response: Response; payload: any };
  try {
    submitted = await requestJson("/generations", apiKey, {
      method: "POST",
      body: JSON.stringify({
        model: "video-wan22",
        image: TEST_IMAGE,
        prompt: TEST_PROMPT,
        cinematic: true,
      }),
    });
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    const errorMessage = error instanceof Error
      ? error.message.replace(/https?:\/\/[^\s]+/g, "[url]").replace(/[\r\n]+/g, " ").slice(0, 180)
      : "not_provided";
    console.error("Submission transport outcome is ambiguous. Do not retry automatically.");
    console.error("Transport error:", errorName, errorMessage);
    throw new Error("Alpha submission outcome unknown");
  }

  if (!submitted.response.ok) {
    const errorCode = typeof submitted.payload?.error?.code === "string" ? submitted.payload.error.code : "not_provided";
    const errorMessage = typeof submitted.payload?.error?.message === "string"
      ? submitted.payload.error.message.replace(/[\\r\\n]+/g, " ").slice(0, 240)
      : "not_provided";
    console.error("Alpha rejected the request. HTTP status:", submitted.response.status);
    console.error("Alpha error code:", errorCode);
    console.error("Alpha error message:", errorMessage);
    throw new Error("Alpha generation request failed");
  }
  const generationId = submitted.payload?.id;
  if (typeof generationId !== "string" || !generationId) {
    console.error("Alpha accepted/answered without a usable generation ID. Do not resubmit.");
    throw new Error("Alpha generation ID missing; outcome requires reconciliation");
  }
  console.log("Alpha accepted the request. Generation ID is intentionally not printed.");

  let readyData: any = null;
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    const { response, payload } = await requestJson(
      "/generations/" + encodeURIComponent(generationId),
      apiKey,
    );
    if (!response.ok) {
      console.log("Status check HTTP:", response.status, "- continuing without resubmitting.");
      continue;
    }
    const status = String(payload?.status || "processing").toLowerCase();
    console.log("Provider status:", status);
    if (status === "failed" || status === "error") {
      throw new Error("Alpha generation reached a failed state");
    }
    if (status === "ready") {
      readyData = payload;
      break;
    }
  }

  if (!readyData) throw new Error("Generation did not become ready within the 12-minute observation window.");

  const rawOutputUrl = readyData?.output?.url;
  if (typeof rawOutputUrl !== "string" || !rawOutputUrl) {
    throw new Error("Ready response did not contain output.url");
  }

  let current = safeDiscoveryUrl(rawOutputUrl);
  console.log("Initial output hostname:", current.hostname);
  for (let hop = 0; hop <= 4; hop++) {
    // Reuses the worker's pinned IPv4 + TLS/SNI transport. No redirect is
    // followed automatically, and no signed URL/path/query is printed.
    const response = await fetchPinnedHttps(current.toString());
    console.log(
      "Output hop",
      hop,
      "hostname:",
      current.hostname,
      "HTTP:",
      response.status,
      "content-type:",
      response.headers.get("content-type") || "not supplied",
    );
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirect response omitted Location");
      current = safeDiscoveryUrl(new URL(location, current).toString());
      continue;
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      throw new Error("Output endpoint did not return HTTP 200");
    }
    await response.body?.cancel().catch(() => {});
    console.log("Discovery complete. No MP4 was downloaded or stored.");
    return;
  }
  throw new Error("Output redirect limit exceeded");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Alpha discovery failed");
  Deno.exit(1);
});
