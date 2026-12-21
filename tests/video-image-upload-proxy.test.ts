import { onRequestPost } from "../functions/api/video-image-upload.js";

const bucket = "lokal-chat-media";
const path = "9ed2a00a-6929-4440-b35f-f8c186d5f116/1dc14467-ed4a-4f99-a8c9-fb02bb4c45f7.jpg";
const baseHeaders = {
  origin: "https://preview.example",
  apikey: "sb_publishable_test",
  authorization: "Bearer user-session-token",
  "x-lokal-upload-bucket": bucket,
  "x-lokal-upload-path": path,
  "x-lokal-upload-token": "signed-upload-token",
  "x-lokal-upload-size": "4",
  "content-type": "image/jpeg",
};

Deno.test("video image proxy streams the raw request body to a scoped signed Storage upload", async () => {
  const originalFetch = globalThis.fetch;
  const forwarded: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = async (input, init = {}) => {
    forwarded.push({ url: String(input), init });
    return new Response(JSON.stringify({ Key: "lokal-chat-media/user/attachment.jpg" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const request = new Request("https://preview.example/api/video-image-upload", {
      method: "POST",
      headers: baseHeaders,
      body: bytes,
    });
    const response = await onRequestPost({ request });
    const payload = await response.json();

    if (!response.ok || payload.success !== true || payload.uploaded !== true) {
      throw new Error("Proxy did not confirm the signed upload");
    }
    if (forwarded.length !== 1) throw new Error("Storage request was not forwarded exactly once");
    const forwardedRequest = forwarded[0];
    const target = new URL(forwardedRequest.url);
    if (target.hostname !== "znendbwkmcldttugvwnr.supabase.co") {
      throw new Error("Upload was forwarded to an unexpected host");
    }
    if (target.pathname !== "/storage/v1/object/upload/sign/lokal-chat-media/" + path) {
      throw new Error("Signed upload path was changed");
    }
    if (target.searchParams.get("token") !== "signed-upload-token") {
      throw new Error("Signed upload token was not forwarded");
    }
    if (forwardedRequest.init.method !== "PUT") throw new Error("Storage upload must use PUT");
    const headers = new Headers(forwardedRequest.init.headers);
    if (headers.get("content-type") !== "image/jpeg") throw new Error("MIME type was not preserved");
    if (headers.get("authorization") !== "Bearer user-session-token") throw new Error("User authorization was not forwarded");
    const body = forwardedRequest.init.body;
    if (!(body instanceof ReadableStream)) throw new Error("Storage upload body must be streamed, not buffered multipart data");
    const received = new Uint8Array(await new Response(body).arrayBuffer());
    if (received.length !== bytes.length || received.some((value, index) => value !== bytes[index])) {
      throw new Error("Storage upload bytes do not match the selected file");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("video image proxy rejects cross-origin requests before contacting Storage", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response(null, { status: 200 });
  };
  try {
    const request = new Request("https://preview.example/api/video-image-upload", {
      method: "POST",
      headers: { ...baseHeaders, origin: "https://attacker.example" },
      body: new Uint8Array([1, 2, 3, 4]),
    });
    const response = await onRequestPost({ request });
    if (response.status !== 403) throw new Error("Cross-origin request was not rejected");
    if (called) throw new Error("Storage was contacted for a rejected cross-origin request");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("video image proxy rejects declared uploads larger than 20 MB", async () => {
  const request = new Request("https://preview.example/api/video-image-upload", {
    method: "POST",
    headers: { ...baseHeaders, "x-lokal-upload-size": String(20 * 1024 * 1024 + 1) },
    body: new Uint8Array([1, 2, 3, 4]),
  });
  const response = await onRequestPost({ request });
  if (response.status !== 400) throw new Error("Oversized upload was not rejected");
});
