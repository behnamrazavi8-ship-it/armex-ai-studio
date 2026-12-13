import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
const app = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("chat uploads selected images directly to private storage using a signed upload URL", () => {
  assert.match(chat, /action:"create_media_upload"/);
  assert.match(chat, /supabase\.storage\.from\(init\.bucket\)\.uploadToSignedUrl\(/);
  assert.match(chat, /action:"complete_media_upload",attachment_id:init\.attachment_id/);
  assert.match(chat, /payload\.attachment_ids=attachments\.map\(item=>item\.id\)/);
  assert.doesNotMatch(chat, /action:"chat_media_upload"|inline_images|inlineImages|FileReader|data_url/);
});

test("signed upload initialization verifies conversation ownership and file limits", () => {
  assert.match(api, /const createChatMediaUpload/);
  assert.match(api, /eq\("id", conversationId\)\.eq\("user_id", userId\)/);
  assert.match(api, /sizeBytes > maxBytes/);
  assert.match(api, /createSignedUploadUrl\(storagePath, \{ upsert: false \}\)/);
});

test("upload completion validates the stored file signature and returns a private URL", () => {
  assert.match(api, /const completeChatMediaUpload/);
  assert.match(api, /hasValidMediaSignature\(bytes, attachment\.mime_type\)/);
  assert.match(api, /createSignedUrl\(attachment\.storage_path, 300\)/);
});

test("chat composer is compact and the chat header has no icon or dashboard-exit control", () => {
  assert.match(chat, /min-height:38px;max-height:58px/);
  assert.match(chat, /max-height:54px/);
  assert.doesNotMatch(chat, /chat-exit/);
  assert.match(app, /id="chat-history-toggle"[^>]*>تاریخچه</);\n  assert.doesNotMatch(app, /chat-conversation-head chat-fullscreen-head/);
  assert.doesNotMatch(app, /id="chat-exit"|>☰</);
});

test("chat module cache key changes so clients receive the latest chat UI and sender", () => {
  assert.match(app, /chat\.js\?v=lokal-smart-chat-image-rewrite-5/);
});
