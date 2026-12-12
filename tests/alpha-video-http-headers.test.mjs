import test from "node:test";
import assert from "node:assert/strict";
import { parsePinnedHttpHeaders } from "../supabase/functions/alpha-video-worker/http-headers.mjs";

test("accepts a single chunked transfer encoding", () => {
  const parsed = parsePinnedHttpHeaders(
    "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nTransfer-Encoding: chunked",
  );
  assert.equal(parsed.status, 200);
  assert.equal(parsed.chunked, true);
  assert.equal(parsed.contentLength, null);
});

test("rejects ambiguous content-length plus chunked framing", () => {
  assert.throws(
    () => parsePinnedHttpHeaders(
      "HTTP/1.1 200 OK\r\nContent-Length: 12\r\nTransfer-Encoding: chunked",
    ),
    /pinned_http_ambiguous_body_framing/,
  );
});

test("rejects unsupported transfer encodings", () => {
  assert.throws(
    () => parsePinnedHttpHeaders("HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip"),
    /pinned_http_transfer_encoding_unsupported/,
  );
});

test("retains strict content-length parsing for non-chunked responses", () => {
  const parsed = parsePinnedHttpHeaders(
    "HTTP/1.1 200 OK\r\nContent-Length: 24\r\nContent-Type: video/mp4",
  );
  assert.equal(parsed.chunked, false);
  assert.equal(parsed.contentLength, 24);
});

test("rejects transfer-encoding chains that are not exactly chunked", () => {
  assert.throws(
    () => parsePinnedHttpHeaders("HTTP/1.1 200 OK\\r\\nTransfer-Encoding: gzip, chunked"),
    /pinned_http_transfer_encoding_unsupported/,
  );
});
