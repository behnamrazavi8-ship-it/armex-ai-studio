import test from "node:test";
import assert from "node:assert/strict";
import { buildImageEditPrompt } from "./image-edit-prompt.mjs";

test("passes the user's image edit instruction to FLUX without extra moderation-sensitive meta text", () => {
  const prompt = "بک گراند تصویر مشکی شود و نورپردازی آبی اجرا شود";
  assert.equal(buildImageEditPrompt(prompt), prompt);
});

test("trims surrounding whitespace but preserves the user's wording", () => {
  assert.equal(buildImageEditPrompt("  make the background black  "), "make the background black");
});

test("does not truncate long valid user instructions", () => {
  const prompt = "x".repeat(2000);
  assert.equal(buildImageEditPrompt(prompt), prompt);
});

test("rejects empty prompts", () => {
  assert.throws(() => buildImageEditPrompt("  "), /IMAGE_EDIT_PROMPT_INVALID/);
});
