import test from "node:test";
import assert from "node:assert/strict";
import { parseCloudflareErrorBody } from "./cloudflare-error.mjs";

test("extracts a Cloudflare error code and safe diagnostic message", () => {
  assert.deepEqual(parseCloudflareErrorBody(JSON.stringify({
    success: false,
    errors: [{ code: 10023, message: "Invalid input_image_0 dimensions" }],
  })), { code: "10023", message: "Invalid input_image_0 dimensions" });
});

test("redacts bearer tokens, URLs, and long encoded values", () => {
  const result = parseCloudflareErrorBody(JSON.stringify({
    errors: [{ code: "bad-request", message: "Bearer secret https://example.test/a?token=x " + "A".repeat(120) }],
  }));
  assert.equal(result.code, "bad-request");
  assert.doesNotMatch(result.message, /secret|example\\.test|A{80}/);
  assert.match(result.message, /\\[redacted\\]/);
  assert.match(result.message, /\\[url\\]/);
});

test("handles non-JSON and empty provider responses without throwing", () => {
  assert.deepEqual(parseCloudflareErrorBody("bad gateway"), { code: "", message: "" });
  assert.deepEqual(parseCloudflareErrorBody(""), { code: "", message: "" });
});
