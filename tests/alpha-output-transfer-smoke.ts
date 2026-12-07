import { fetchPinnedHttps } from "../supabase/functions/alpha-video-worker/pinned-http.ts";

const API_BASE = "https://api.appalpha.ir/v1";
const GENERATION_ID = "e2ed630e-5163-40e8-8e5c-de5f0b878218";
const EXPECTED_HOST = "api.appalpha.ir";
const MAX_BYTES = 50 * 1024 * 1024;

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing required secret: " + name);
  return value;
}

async function getGeneration(apiKey: string): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(API_BASE + "/generations/" + GENERATION_ID, {
      method: "GET",
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error("Alpha generation lookup failed with HTTP " + response.status);
    }
    const payload = await response.json();
    return payload?.data ?? payload?.generation ?? payload;
  } finally {
    clearTimeout(timer);
  }
}

function extractOutputUrl(generation: any): string {
  const value = generation?.output?.url ?? generation?.output_url ??
    generation?.video_url ?? (typeof generation?.output === "string" ? generation.output : null);
  if (typeof value !== "string" || !value) {
    throw new Error("Existing ready generation has no output URL");
  }
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== EXPECTED_HOST ||
    (url.port && url.port !== "443") ||
    url.username || url.password
  ) {
    throw new Error("Existing output URL failed the exact-host HTTPS guard");
  }
  return value;
}

async function main() {
  const apiKey = required("ALPHA_API_KEY");
  console.log("Starting one-time, GET-only transfer smoke test for the existing paid generation.");
  console.log("Generation ID:", GENERATION_ID);

  const generation = await getGeneration(apiKey);
  const status = String(generation?.status ?? "").toLowerCase();
  if (status !== "ready") throw new Error("Existing Alpha generation is not ready");
  const model = typeof generation?.model === "string" ? generation.model : "not_provided";
  console.log("Provider status:", status, "model:", model);

  const outputUrl = extractOutputUrl(generation);
  // fetchPinnedHttps pins DNS to a validated public IPv4 and verifies TLS/SNI
  // against the hostname. It does not follow redirects.
  const response = await fetchPinnedHttps(outputUrl);
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Pinned output transfer returned HTTP " + response.status + "; no redirect was followed");
  }
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "video/mp4") {
    await response.body?.cancel().catch(() => {});
    throw new Error("Output content type was not video/mp4");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Output exceeded the 50 MiB safety limit");
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("Output response had no readable body");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BYTES) throw new Error("Output exceeded the 50 MiB streaming safety limit");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  if (total < 12) throw new Error("Downloaded output was too small to be a valid MP4");
  if (Number.isFinite(declaredLength) && declaredLength > 0 && total !== declaredLength) {
    throw new Error("Downloaded byte count did not match Content-Length");
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // ISO BMFF/MP4 files contain the ftyp box type at bytes 4..7.
  const signature = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  if (signature !== "ftyp") throw new Error("Downloaded file did not contain the MP4 ftyp signature");

  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");

  console.log("Secure transfer verification:", JSON.stringify({
    http_status: response.status,
    content_type: contentType,
    bytes_downloaded: total,
    mp4_signature: signature,
    sha256,
    destination: "ephemeral runner memory only",
    persisted: false,
    artifact_uploaded: false,
    redirects_followed: false,
  }));

  // Explicitly release in-memory references; no file, artifact, or Storage upload is made.
  chunks.length = 0;
  bytes.fill(0);
  console.log("Transfer smoke test passed. No generation POST and no persistent storage write occurred.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Transfer smoke test failed");
  Deno.exit(1);
});
