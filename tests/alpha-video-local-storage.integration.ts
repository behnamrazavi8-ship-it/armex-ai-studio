import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchAndStoreVerifiedMp4 } from "../supabase/functions/alpha-video-worker/output-transfer.mjs";

const apiUrl = Deno.env.get("API_URL");
const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY");
if (!apiUrl || !serviceRoleKey) {
  throw new Error("Missing local Supabase test environment");
}

const BUCKET = "lokal-chat-media";
const admin = createClient(apiUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fixtureMp4(): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0, 0, 0, 32], 0);
  bytes.set(new TextEncoder().encode("ftyp"), 4);
  bytes.set(new TextEncoder().encode("isom"), 8);
  bytes.set([0, 0, 2, 0], 12);
  bytes.set(new TextEncoder().encode("isomiso2"), 16);
  bytes.set(new TextEncoder().encode("lokal-ci"), 24);
  return bytes;
}

const path = "ci/" + crypto.randomUUID() + ".mp4";
const expectedBytes = fixtureMp4();
const expectedHash = Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256", expectedBytes)),
).map((value) => value.toString(16).padStart(2, "0")).join("");

try {
  const { data: bucket, error: bucketError } = await admin.storage.getBucket(BUCKET);
  if (bucketError) throw new Error("Local bucket lookup failed: " + bucketError.message);
  assert(bucket?.public === false, "Storage bucket must be private");
  assert(bucket?.file_size_limit === 52428800, "Storage bucket must enforce 50 MiB limit");
  assert(
    Array.isArray(bucket?.allowed_mime_types) && bucket.allowed_mime_types.includes("video/mp4"),
    "Storage bucket must allow video/mp4",
  );

  const transferred = await fetchAndStoreVerifiedMp4({
    rawUrl: "https://alpha-output.test/fixture.mp4",
    allowedHosts: new Set(["alpha-output.test"]),
    fetchOutput: async () => new Response(expectedBytes, {
      status: 200,
      headers: {
        "content-type": "video/mp4",
        "content-length": String(expectedBytes.byteLength),
      },
    }),
    storage: admin.storage,
    bucket: BUCKET,
    storagePath: path,
    maxBytes: 50 * 1024 * 1024,
  });

  assert(transferred.bytes === expectedBytes.byteLength, "Transfer byte count mismatch");
  assert(transferred.sha256 === expectedHash, "Transfer SHA-256 mismatch");

  const { data: signed, error: signedError } = await admin.storage
    .from(BUCKET).createSignedUrl(path, 60);
  if (signedError || !signed?.signedUrl) {
    throw new Error("Could not create private signed URL: " + (signedError?.message || "missing URL"));
  }
  const signedUrl = new URL(signed.signedUrl, apiUrl).toString();
  const signedResponse = await fetch(signedUrl);
  assert(signedResponse.ok, "Signed URL could not retrieve stored MP4");
  const downloaded = new Uint8Array(await signedResponse.arrayBuffer());
  assert(downloaded.byteLength === expectedBytes.byteLength, "Signed download byte count mismatch");
  assert(downloaded.every((value, index) => value === expectedBytes[index]), "Signed download bytes differ");

  const publicUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const publicResponse = await fetch(publicUrl);
  assert(!publicResponse.ok, "Private bucket unexpectedly served a public object URL");

  console.log(JSON.stringify({
    ok: true,
    bucket: BUCKET,
    private: true,
    bytes: transferred.bytes,
    sha256: transferred.sha256,
    signedUrlDownload: "passed",
    publicUrlDenied: true,
  }));
} finally {
  const { error } = await admin.storage.from(BUCKET).remove([path]);
  if (error) throw new Error("Local test object cleanup failed: " + error.message);
}
