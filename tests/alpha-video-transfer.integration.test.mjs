import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fetchAndStoreVerifiedMp4, safeOutputUrl } from "../supabase/functions/alpha-video-worker/output-transfer.mjs";

const allowedHosts = new Set(["alpha-output.test"]);
const storagePath = "user-123/video/job-456.mp4";

function makeMp4() {
  const bytes = new Uint8Array(24);
  bytes.set([0, 0, 0, 24], 0);
  bytes.set(new TextEncoder().encode("ftyp"), 4);
  bytes.set(new TextEncoder().encode("isom"), 8);
  bytes.set([0, 0, 2, 0], 12);
  bytes.set(new TextEncoder().encode("isomiso2"), 16);
  return bytes;
}

function makeStorage() {
  const objects = new Map();
  const calls = [];
  return {
    objects,
    calls,
    from(bucket) {
      assert.equal(bucket, "lokal-chat-media");
      return {
        async remove(paths) {
          calls.push({ op: "remove", paths });
          for (const path of paths) objects.delete(path);
          return { error: null };
        },
        async upload(path, blob, options) {
          calls.push({ op: "upload", path, options });
          if (objects.has(path) && options.upsert !== true) {
            return { error: { message: "object_exists" } };
          }
          objects.set(path, { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type });
          return { error: null };
        },
      };
    },
  };
}

test("verified MP4 transfer downloads bytes, hashes them and stores the private-bucket object", async () => {
  const bytes = makeMp4();
  const storage = makeStorage();
  let requestedUrl = "";
  const result = await fetchAndStoreVerifiedMp4({
    rawUrl: "https://alpha-output.test/result.mp4",
    allowedHosts,
    fetchOutput: async (url) => {
      requestedUrl = url;
      return new Response(bytes, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": String(bytes.length) },
      });
    },
    storage,
    bucket: "lokal-chat-media",
    storagePath,
  });

  assert.equal(requestedUrl, "https://alpha-output.test/result.mp4");
  assert.equal(result.bytes, bytes.length);
  assert.equal(result.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.deepEqual([...storage.objects.get(storagePath).bytes], [...bytes]);
  assert.equal(storage.objects.get(storagePath).type, "video/mp4");
  assert.deepEqual(storage.calls.map((call) => call.op), ["remove", "upload"]);
  assert.deepEqual(storage.calls[1].options, { contentType: "video/mp4", upsert: false });
});

test("output URL validation rejects unapproved hosts, HTTP, credentials and IP literals", () => {
  for (const url of [
    "https://attacker.test/video.mp4",
    "http://alpha-output.test/video.mp4",
    "https://user:pass@alpha-output.test/video.mp4",
    "https://127.0.0.1/video.mp4",
    "https://alpha-output.test:444/video.mp4",
  ]) {
    assert.throws(() => safeOutputUrl(url, allowedHosts), /provider_output_url_rejected/, url);
  }
  assert.equal(
    safeOutputUrl("https://alpha-output.test/video.mp4", allowedHosts),
    "https://alpha-output.test/video.mp4",
  );
});

test("transfer rejects HTML, invalid MP4 signatures, oversized and non-200 responses before storage", async (t) => {
  const cases = [
    {
      name: "HTML response",
      response: () => new Response("<html>not a video</html>", {
        status: 200, headers: { "content-type": "text/html" },
      }),
      expected: /invalid_video_output_content_type/,
    },
    {
      name: "invalid MP4 signature",
      response: () => new Response(new Uint8Array(24), {
        status: 200, headers: { "content-type": "video/mp4" },
      }),
      expected: /video_mp4_signature_invalid/,
    },
    {
      name: "declared oversized response",
      response: () => new Response(null, {
        status: 200, headers: { "content-type": "video/mp4", "content-length": "101" },
      }),
      expected: /video_output_too_large/,
      maxBytes: 100,
    },
    {
      name: "provider temporary error",
      response: () => new Response("temporarily unavailable", {
        status: 503, headers: { "content-type": "text/plain" },
      }),
      expected: /output_download_http_503/,
    },
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      const storage = makeStorage();
      await assert.rejects(
        fetchAndStoreVerifiedMp4({
          rawUrl: "https://alpha-output.test/result.mp4",
          allowedHosts,
          fetchOutput: async () => item.response(),
          storage,
          bucket: "lokal-chat-media",
          storagePath,
          maxBytes: item.maxBytes ?? 1024,
        }),
        item.expected,
      );
      assert.equal(storage.objects.size, 0);
      assert.equal(storage.calls.length, 0);
    });
  }
});
