import test from "node:test";
import assert from "node:assert/strict";
import { decodeUnicodeEnv } from "../supabase/functions/armex-api/unicode-env.mjs";

test("decodes the ASCII Unicode code-point format for Persian account names", () => {
  const encoded = "unicode:0628 0647 0646 0627 0645 0020 0627 062F 06CC 0628 0020 0631 0636 0648 06CC";
  assert.equal(decodeUnicodeEnv(encoded), "بهنام ادیب رضوی");
});

test("keeps existing untagged UTF-8 account names unchanged", () => {
  assert.equal(decodeUnicodeEnv("بهنام ادیب رضوی"), "بهنام ادیب رضوی");
});

test("rejects malformed, surrogate, and out-of-range tagged values", () => {
  assert.equal(decodeUnicodeEnv("unicode:"), null);
  assert.equal(decodeUnicodeEnv("unicode:0628 nope"), null);
  assert.equal(decodeUnicodeEnv("unicode:D800"), null);
  assert.equal(decodeUnicodeEnv("unicode:110000"), null);
});
