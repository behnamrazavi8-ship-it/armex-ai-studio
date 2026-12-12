import { onRequestPost } from "../functions/api/video-video-upload.js";

const bucket = "lokal-zharf-videos";
const path = "9ed2a00a-6929-4440-b35f-f8c186d5f116/input/1dc14467-ed4a-4f99-a8c9-fb02bb4c45f7.mp4";
const baseHeaders = {
  origin: "https://preview.example",
  apikey: "sb_publishable_test",
  authorization: "Bearer user-session-token",
  "x-lokal-upload-bucket": bucket,
  "x-lokal-upload-path": path,
  "x-lokal-upload-token": "signed-upload-token",
  "x-lokal-upload-size": "4",
  "content-type": "video/mp4",
};

Deno.test("V2V proxy streams only a scoped private MP4 upload", async () => {
  const originalFetch = globalThis.fetch;
  const forwarded: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = async (input, init = {}) => {
    forwarded.push({ url: String(input), init });
    return new Response(JSON.stringify({ Key: "lokal-zharf-videos/user/input/source.mp4" }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  try {
    const bytes = new Uint8Array([0, 0, 0, 4]);
    const request = new Request("https://preview.example/api/video-video-upload", {
      method: "POST", headers: baseHeaders, body: bytes,
    });
    const response = await onRequestPost({ request });
    const payload = await response.json();
    if (!response.ok || payload.success !== true || payload.uploaded !== true) {
      throw new Error("V2V proxy did not confirm the signed upload");
    }
    if (forwarded.length !== 1) throw new Error("Storage request was not forwarded exactly once");
    const target = new URL(forwarded[0].url);
    if (target.hostname !== "znendbwkmcldttugvwnr.supabase.co") throw new Error("Unexpected storage host");
    if (target.pathname !== "/storage/v1/object/upload/sign/" + bucket + "/" + path) throw new Error("Signed upload path changed");
    if (target.searchParams.get("token") !== "signed-upload-token") throw new Error("Signed upload token missing");
    if (forwarded[0].init.method !== "PUT") throw new Error("Storage upload must use PUT");
    const headers = new Headers(forwarded[0].init.headers);
    if (headers.get("content-type") !== "video/mp4") throw new Error("MP4 MIME type was not preserved");
    if (headers.get("authorization") !== "Bearer user-session-token") throw new Error("User authorization was not forwarded");
    const body = forwarded[0].init.body;
    if (!(body instanceof ReadableStream)) throw new Error("Video bytes must be streamed");
    const received = new Uint8Array(await new Response(body).arrayBuffer());
    if (received.length !== bytes.length || received.some((value, index) => value !== bytes[index])) {
      throw new Error("Streamed video bytes changed");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("V2V proxy rejects non-MP4 files and paths outside the private input prefix", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("must not reach Storage"); };
  try {
    const badMime = new Request("https://preview.example/api/video-video-upload", {
      method: "POST", headers: { ...baseHeaders, "content-type": "video/webm" }, body: new Uint8Array([1]),
    });
    const mimeResponse = await onRequestPost({ request: badMime });
    if (mimeResponse.status !== 415) throw new Error("Non-MP4 video was not rejected");

    const badPath = new Request("https://preview.example/api/video-video-upload", {
      method: "POST", headers: { ...baseHeaders, "x-lokal-upload-path": "user/elsewhere/source.mp4" }, body: new Uint8Array([1]),
    });
    const pathResponse = await onRequestPost({ request: badPath });
    if (pathResponse.status !== 400) throw new Error("Unscoped video path was not rejected");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
