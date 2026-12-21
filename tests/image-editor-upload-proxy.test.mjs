import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost, readBoundedImageBody } from "../functions/api/armex-api.js";

const endpoint = "https://preview.example/api/armex-api";
const conversationId = "9ed2a00a-6929-4440-b35f-f8c186d5f116";
const headers = {
  origin: "https://preview.example",
  apikey: "sb_publishable_test",
  authorization: "Bearer user-session-token",
  "content-type": "image/jpeg",
};

test("image editor proxy buffers and forwards the complete raw image body", async () => {
  const originalFetch = globalThis.fetch;
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  let forwarded = null;
  globalThis.fetch = async (input, init = {}) => {
    forwarded = { url: String(input), init };
    return new Response(JSON.stringify({
      success: true,
      attachment: { id: "1dc14467-ed4a-4f99-a8c9-fb02bb4c45f7", status: "ready" },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      action: "chat_media_upload",
      conversation_id: conversationId,
      mime_type: "image/jpeg",
      filename: "source.jpg",
      size_bytes: String(bytes.byteLength),
    }).toString();
    const response = await onRequestPost({
      request: new Request(url, { method: "POST", headers, body: bytes }),
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.success, true);
    assert.ok(forwarded, "image request must reach the Supabase API");
    assert.equal(new URL(forwarded.url).searchParams.get("action"), "chat_media_upload");
    assert.ok(forwarded.init.body instanceof ArrayBuffer, "image body must be buffered before proxying");
    assert.deepEqual(new Uint8Array(forwarded.init.body), bytes);
    assert.equal(new Headers(forwarded.init.headers).get("content-type"), "image/jpeg");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("image editor proxy rejects incomplete image bodies before calling Supabase", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response(null, { status: 200 });
  };

  try {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      action: "chat_media_upload",
      conversation_id: conversationId,
      mime_type: "image/jpeg",
      filename: "source.jpg",
      size_bytes: "4",
    }).toString();
    const response = await onRequestPost({
      request: new Request(url, { method: "POST", headers, body: new Uint8Array([0xff, 0xd8]) }),
    });

    assert.equal(response.status, 400);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("image editor proxy rejects unsupported and oversized image metadata", async () => {
  const request = new Request(endpoint + "?" + new URLSearchParams({
    action: "chat_media_upload",
    conversation_id: conversationId,
    mime_type: "image/gif",
    filename: "source.gif",
    size_bytes: "4",
  }), { method: "POST", headers, body: new Uint8Array([1, 2, 3, 4]) });
  const response = await onRequestPost({ request });
  assert.equal(response.status, 400);
});


test("stalled image request returns promptly even when stream cancellation never settles", async () => {
  const stream = new ReadableStream({
    pull() { return new Promise(() => {}); },
    cancel() { return new Promise(() => {}); },
  });
  const request = new Request(endpoint, {
    method: "POST",
    headers,
    body: stream,
    duplex: "half",
  });
  const started = Date.now();
  const result = await readBoundedImageBody(request, 4, 15);
  assert.deepEqual(result, { error: "timeout" });
  assert.ok(Date.now() - started < 500, "timeout handling must not wait for reader.cancel()");
});