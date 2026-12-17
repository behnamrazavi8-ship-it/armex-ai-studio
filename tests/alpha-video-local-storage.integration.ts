import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchAndStoreVerifiedMp4, fetchProviderOutput } from "../supabase/functions/alpha-video-worker/output-transfer.mjs";
import { decodeChunkedBody } from "../supabase/functions/alpha-video-worker/pinned-http.ts";

const apiUrl = Deno.env.get("API_URL");
const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY");
if (!apiUrl || !serviceRoleKey) {
  throw new Error("Missing isolated local Supabase Storage credentials");
}

const BUCKET = "lokal-chat-media";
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
    "4;part=one\r\nftyp\r\n4\r\nisom\r\n0\r\nX-Checksum: test\r\n\r\n",
  ));
  assert(new TextDecoder().decode(decoded) === "ftypisom", "Chunked decoder did not join payload chunks");
  let rejected = false;
  try {
    decodeChunkedBody(encoder.encode("4\r\nftypXX0\r\n\r\n"));
  } catch {
    rejected = true;
  }
  assert(rejected, "Chunked decoder accepted a malformed chunk terminator");
  console.log("ALPHA_CHUNKED_HTTP_DECODER_TEST_PASSED");
}

verifyChunkedHttpDecoder();

// A deterministic, valid MP4 container fixture keeps this Storage integration
// test independent of Alpha's expiring output URLs and GitHub-runner egress.
// Live provider retrieval is covered separately and must not gate Storage CI.
const fixture = new Uint8Array([
  0x00,0x00,0x00,0x18,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d,
  0x00,0x00,0x00,0x00,0x69,0x73,0x6f,0x6d,0x61,0x76,0x63,0x31,
]);
const OUTPUT_HOST = "alpha-output-fixture.invalid";
const fixtureFetch = async (requestedUrl: string): Promise<Response> => {
  const pathname = new URL(requestedUrl).pathname;
  if (pathname === "/ci-redirect") {
    return new Response(null, { status: 302, headers: { Location: "/ci-final" } });
  }
  return new Response(fixture.slice(), {
    status: 200,
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(fixture.byteLength),
    },
  });
};

const path = "ci/alpha-storage-fixture-" + crypto.randomUUID() + ".mp4";
let stored = false;

try {
  let { data: bucket, error: bucketError } = await admin.storage.getBucket(BUCKET);
  if (bucketError) {
    const { error: createError } = await admin.storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: MAX_BYTES,
      allowedMimeTypes: [
        "image/jpeg", "image/png", "image/webp",
        "video/mp4", "video/webm", "video/quicktime",
      ],
    });
    if (createError) throw new Error("Local bucket creation failed: " + createError.message);
    const verified = await admin.storage.getBucket(BUCKET);
    bucket = verified.data;
    bucketError = verified.error;
  }
  if (bucketError) throw new Error("Local bucket lookup failed: " + bucketError.message);
  const { error: updateError } = await admin.storage.updateBucket(BUCKET, {
    public: false,
    fileSizeLimit: MAX_BYTES,
    allowedMimeTypes: [
      "image/jpeg", "image/png", "image/webp",
      "video/mp4", "video/webm", "video/quicktime",
    ],
  });
  if (updateError) throw new Error("Local bucket configuration failed: " + updateError.message);
  const configured = await admin.storage.getBucket(BUCKET);
  bucket = configured.data;
  bucketError = configured.error;
  if (bucketError) throw new Error("Local bucket verification failed: " + bucketError.message);
  assert(bucket?.public === false, "Storage bucket must be private");
  assert(Number(bucket?.file_size_limit) === MAX_BYTES, "Storage bucket must enforce 50 MiB limit");
  assert(
    Array.isArray(bucket?.allowed_mime_types) && bucket.allowed_mime_types.includes("video/mp4"),
    "Storage bucket must allow video/mp4",
  );

  console.log("Uploading deterministic MP4 fixture through the production worker helper into disposable local Supabase Storage.");
  const transferred = await fetchAndStoreVerifiedMp4({
    rawUrl: "https://" + OUTPUT_HOST + "/ci-redirect",
    allowedHosts: new Set([OUTPUT_HOST]),
    fetchOutput: (validatedUrl: string, hosts: Set<string>) =>
      fetchProviderOutput(validatedUrl, hosts, fixtureFetch),
    storage: admin.storage,
    bucket: BUCKET,
    storagePath: path,
    maxBytes: MAX_BYTES,
  });
  stored = true;
  assert(transferred.bytes === fixture.byteLength, "Transfer returned an unexpected MP4 byte count");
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
  assert(downloadedHash === transferred.sha256, "Stored MP4 SHA-256 does not match source");

  const publicUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const publicResponse = await fetch(publicUrl, { redirect: "error" });
  assert(!publicResponse.ok, "Private bucket unexpectedly served a public object URL");

  console.log("ALPHA_PRIVATE_LOCAL_STORAGE_INTEGRATION_PASSED", JSON.stringify({
    source: "deterministic_mp4_fixture",
    redirect_validation: "passed",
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
