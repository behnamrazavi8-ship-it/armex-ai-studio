import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const editor = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");
const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/armex-api/image-edit-api.ts", import.meta.url), "utf8");

test("dedicated Image Editor accepts up to three images in one selection", () => {
  assert.match(editor, /id="ie-file"[^>]*multiple/);
  assert.match(editor, /files\.length > 3/);
  assert.match(editor, /for \(let index = 0; index < selectedFiles.length; index\+\+\)/);
});

test("selected source images can be removed individually and final output download remains available", () => {
  assert.match(editor, /className = "ie-remove-source"/);
  assert.match(editor, /selectedFiles\.splice\(index, 1\)/);
  assert.match(editor, /aria-label", "حذف تصویر شماره "/);
  assert.match(editor, /id="ie-download"[^>]*>دانلود تصویر نهایی/);
  assert.match(editor, /localUrls\\.forEach\\(\\(url\\) => window\\.setTimeout\\(\\(\\) => URL\\.revokeObjectURL\\(url\\), 60000\\)\\)/);
});

test("dedicated Image Editor uses the authenticated same-origin raw upload route and shared edit_image path", () => {
  assert.match(editor, /action: "chat_media_upload"/);
  assert.match(editor, /uploaded\.attachment\.status !== "ready"/);
  assert.doesNotMatch(editor, /uploadToSignedUrl|create_media_upload|complete_media_upload/);
  assert.match(editor, /action: "edit_image"/);
  assert.match(editor, /conversation_id: conversationId, attachment_ids:/);
  assert.match(chat, /action:"edit_image"/);
  assert.match(chat, /conversation_id:conversationId,attachment_ids:/);
  assert.doesNotMatch(editor, /IMAGE_EDIT_QUEUE_ROLLED_OUT|IMAGE_EDIT_WORKER_READY/);
});

test("Image Editor preserves original image bytes and enforces the server's 20 MB image limit", () => {
  assert.match(editor, /file\.size > 20 \* 1024 \* 1024/);
  assert.match(editor, /file, \{ raw: true \}/);
  assert.doesNotMatch(editor, /prepareImage|canvas\.toBlob|toDataURL|base64/);
});

test("the shared image edit API accepts one to three secure attachments and enqueues the existing multi-image worker job", () => {
  assert.match(api, /attachmentIds\.length > 3/);
  assert.match(api, /armex_enqueue_image_edit_multi/);
  assert.match(api, /p_input_storage_paths: paths/);
});

\ntest("multi-image edit worker submits each reference independently and persists multiple outputs", async () => {
  const worker = await readFile(new URL("../supabase/functions/image-edit-worker/index.ts", import.meta.url), "utf8");
  assert.match(worker, /for \(let i = 0; i < paths\.length; i\+\+\)/);
  assert.match(worker, /callFlux\(accountId, apiToken, String\(job\.prompt\), \[reference\]\)/);
  assert.match(worker, /armex_complete_image_edit_job_multi/);
  assert.match(worker, /p_output_storage_paths: outputPaths/);
  assert.doesNotMatch(worker, /callFlux\(accountId, apiToken, String\(job\.prompt\), references\)/);
});

test("Image Editor renders and downloads one result per selected image", () => {
  assert.match(editor, /currentOutputUrls/);
  assert.match(editor, /outputs\.forEach\(\(outputUrl, index\)/);
  assert.match(editor, /lokal-ai-edited-image-" \+ \(index \+ 1\)/);
  assert.match(api, /image_urls: validOutputUrls/);
});
