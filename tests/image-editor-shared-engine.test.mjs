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
  assert.match(editor, /window\.setTimeout\(\(\) => URL\.revokeObjectURL\(localUrl\), 60000\)/);
});

test("dedicated Image Editor uses the same secure upload and edit_image request path as Smart Chat", () => {
  assert.match(editor, /action: "create_media_upload"/);
  assert.match(editor, /uploadToSignedUrl/);
  assert.match(editor, /action: "complete_media_upload"/);
  assert.match(editor, /action: "edit_image"/);
  assert.match(editor, /conversation_id: conversationId, attachment_ids:/);
  assert.match(chat, /action:"edit_image"/);
  assert.match(chat, /conversation_id:conversationId,attachment_ids:/);
  assert.doesNotMatch(editor, /IMAGE_EDIT_QUEUE_ROLLED_OUT|IMAGE_EDIT_WORKER_READY/);
});

test("the shared image edit API accepts one to three secure attachments and enqueues the existing multi-image worker job", () => {
  assert.match(api, /attachmentIds\.length > 3/);
  assert.match(api, /armex_enqueue_image_edit_multi/);
  assert.match(api, /p_input_storage_paths: paths/);
});
