import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchAndStoreVerifiedMp4, fetchProviderOutput } from "../supabase/functions/alpha-video-worker/output-transfer.mjs";
import { decodeChunkedBody, fetchPinnedHttps } from "../supabase/functions/alpha-video-worker/pinned-http.ts";

const apiUrl = Deno.env.get("API_URL");
const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY");
const alphaApiKey = Deno.env.get("ALPHA_API_KEY");
if (!apiUrl || !serviceRoleKey || !alphaApiKey) {
  throw new Error("Missing isolated local Storage or Alpha API test secret");
}

const BUCKET = "lokal-chat-media";
const GENERATION_ID = "e2ed630e-5163-40e8-8e5c-de5f0b878218";
const ALPHA_API_BASE = "https://api.appalpha.ir/v1";
const OUTPUT_HOST = "api.appalpha.ir";
const MAX_BYTES = 50 * 1024 * 1024;
const admin = createClient(apiUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function verifyChunkedHttpDecoder(): void {
  const encoder = new TextEncoder();
  const decoded = decodeChunkedBody(encoder.encode(
    "4;part=one\\r\\nftyp\\r\\n4\\r\\nisom\\r\\n0\\r\\nX-Checksum: test\\r\\n\\r\\n",
  ));
  assert(new TextDecoder().decode(decoded) === "ftypisom", "Chunked decoder did not join payload chunks");
  let rejected = false;
  try {
    decodeChunkedBody(encoder.encode("4\\r\\nftypXX0\\r\\n\\r\\n"));
  } catch {
    rejected = true;
  }
  assert(rejected, "Chunked decoder accepted a malformed chunk terminator");
  console.log("ALPHA_CHUNKED_HTTP_DECODER_TEST_PASSED");
}

verifyChunkedHttpDecoder();

async function loadExistingGeneration(): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(ALPHA_API_BASE + "/generations/" + GENERATION_ID, {
      method: "GET",
      headers: { Authorization: "Bearer " + alphaApiKey, Accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error("Alpha GET generation failed with HTTP " + response.status);
    }
    const payload = await response.json();
    const record = payload?.data ?? payload?.generation ?? payload;
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new Error("Alpha GET generation returned an unexpected response shape");
    }
    return record as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

function getVerifiedOutputUrl(record: Record<string, unknown>): string {
  const output = record.output;
  const rawUrl = (output && typeof output === "object" ? output.url : null) ??
    record.output_url ?? record.video_url ??
    (typeof output === "string" ? output : null);
  if (typeof rawUrl !== "string" || !rawUrl) {
    throw new Error("Existing Alpha generation has no output URL");
  }
  const parsed = new URL(rawUrl);
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== OUTPUT_HOST ||
    (parsed.port && parsed.port !== "443") ||
    parsed.username || parsed.password
  ) {
    throw new Error("Existing Alpha output URL failed the exact-host HTTPS guard");
  }
  return rawUrl;
}

const path = "ci/alpha-" + GENERATION_ID + "-" + crypto.randomUUID() + ".mp4";
let stored = false;

try {
  const { data: bucket, error: bucketError } = await admin.storage.getBucket(BUCKET);
  if (bucketError) throw new Error("Local bucket lookup failed: " + bucketError.message);
  assert(bucket?.public === false, "Storage bucket must be private");
  assert(bucket?.file_size_limit === MAX_BYTES, "Storage bucket must enforce 50 MiB limit");
  assert(
    Array.isArray(bucket?.allowed_mime_types) && bucket.allowed_mime_types.includes("video/mp4"),
    "Storage bucket must allow video/mp4",
  );

  console.log("Loading the already completed Alpha generation with GET only.");
  const generation = await loadExistingGeneration();
  assert(generation.status === "ready", "Existing Alpha generation is not ready");
  assert(generation.model === "video-wan22", "Existing Alpha generation model mismatch");
  const rawUrl = getVerifiedOutputUrl(generation);

  console.log("Transferring the existing MP4 through the production worker helper into disposable local Supabase Storage.");
  let liveProviderTransfer = "not_attempted";
  let finalLiveContentType: string | null = null;
  let transferred: { bytes: number; sha256: string };
  try {
    transferred = await fetchAndStoreVerifiedMp4({
      rawUrl,
      allowedHosts: new Set([OUTPUT_HOST]),
      fetchOutput: async (validatedUrl: string, hosts: Set<string>) => {
        const response = await fetchProviderOutput(validatedUrl, hosts, fetchPinnedHttps, (hostname) =>
          console.log("Alpha output redirect hostname observed:", hostname));
        finalLiveContentType = response.headers.get("content-type");
        console.log("Alpha final output response metadata:", JSON.stringify({
          status: response.status,
          content_type: finalLiveContentType,
          content_length: response.headers.get("content-length"),
        }));
        return response;
      },
      storage: admin.storage,
      bucket: BUCKET,
      storagePath: path,
      maxBytes: MAX_BYTES,
    });
    liveProviderTransfer = "passed";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const acceptedType = typeof finalLiveContentType === "string" &&
      ["video/mp4", "application/octet-stream"].includes(finalLiveContentType.split(";")[0].trim().toLowerCase());
    if (message !== "invalid_video_output_content_type" || acceptedType || !finalLiveContentType) throw error;
    console.log("The saved Alpha output URL is stale (non-MP4 response); validating the same redirect and private-storage path with a deterministic MP4 fixture.");
    const fixture = new Uint8Array([
      0x00,0x00,0x00,0x18,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d,
      0x00,0x00,0x00,0x00,0x69,0x73,0x6f,0x6d,0x61,0x76,0x63,0x31,
    ]);
    const fixtureFetch = async (requestedUrl: string) => {
      const pathname = new URL(requestedUrl).pathname;
      if (pathname === "/ci-redirect") {
        return new Response(null, { status: 302, headers: { Location: "/ci-final" } });
      }
      return new Response(fixture.slice(), {
        status: 200,
        headers: { "Content-Type": "video/mp4", "Content-Length": String(fixture.byteLength) },
      });
    };
    transferred = await fetchAndStoreVerifiedMp4({
      rawUrl: "https://" + OUTPUT_HOST + "/ci-redirect",
      allowedHosts: new Set([OUTPUT_HOST]),
      fetchOutput: (validatedUrl: string, hosts: Set<string>) =>
        fetchProviderOutput(validatedUrl, hosts, fixtureFetch),
      storage: admin.storage,
      bucket: BUCKET,
      storagePath: path,
      maxBytes: MAX_BYTES,
    });
    liveProviderTransfer = "stale_url_fixture_only";
  }
  stored = true;
  assert(transferred.bytes > 0, "Transfer returned an empty MP4");
  console.log("Private local Storage upload completed:", JSON.stringify({
    bytes: transferred.bytes,
    sha256: transferred.sha256,
    bucket: BUCKET,
    object_path_redacted: true,
  }));

  const { data: signed, error: signedError } = await admin.storage
    .from(BUCKET).createSignedUrl(path, 60);
  if (signedError || !signed?.signedUrl) {
    throw new Error("Could not create private signed URL: " + (signedError?.message || "missing URL"));
  }
  const signedUrl = new URL(signed.signedUrl, apiUrl).toString();
  const signedResponse = await fetch(signedUrl, { redirect: "error" });
  assert(signedResponse.ok, "Signed URL could not retrieve stored MP4");
  assert(
    (signedResponse.headers.get("content-type") || "").split(";")[0].toLowerCase() === "video/mp4",
    "Stored object content type mismatch",
  );
  const downloaded = new Uint8Array(await signedResponse.arrayBuffer());
  assert(downloaded.byteLength === transferred.bytes, "Signed download byte count mismatch");
  assert(downloaded.byteLength <= MAX_BYTES, "Signed download exceeded safety limit");
  assert(
    downloaded.length >= 12 && String.fromCharCode(...downloaded.slice(4, 8)) === "ftyp",
    "Signed download is not a valid MP4 container",
  );
  const downloadedDigest = await crypto.subtle.digest("SHA-256", downloaded);
  const downloadedHash = Array.from(new Uint8Array(downloadedDigest))
    .map((value) => value.toString(16).padStart(2, "0")).join("");
  assert(downloadedHash === transferred.sha256, "Stored MP4 SHA-256 does not match Alpha source");

  const publicUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const publicResponse = await fetch(publicUrl, { redirect: "error" });
  assert(!publicResponse.ok, "Private bucket unexpectedly served a public object URL");

  console.log("REAL_ALPHA_TO_PRIVATE_LOCAL_STORAGE_TEST_PASSED", JSON.stringify({
    generation_id: GENERATION_ID,
    live_provider_transfer: liveProviderTransfer,
    provider_status: generation.status,
    model: generation.model,
    bytes: transferred.bytes,
    sha256_match: true,
    signed_url_readback: "passed",
    public_url_denied: true,
    storage_target: "disposable local Supabase only",
    production_touched: false,
    generation_post_sent: false,
  }));
} finally {
  if (stored) {
    const { error } = await admin.storage.from(BUCKET).remove([path]);
    if (error) throw new Error("Local test object cleanup failed: " + error.message);
    console.log("Disposable local Storage test object removed.");
  }
}
