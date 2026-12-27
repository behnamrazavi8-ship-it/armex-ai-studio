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
  assert.match(app, /id="chat-history-toggle"[^>]*>تاریخچه</);
  assert.doesNotMatch(app, /chat-conversation-head chat-fullscreen-head/);
  assert.doesNotMatch(app, /id="chat-exit"|>☰</);
});

test("chat module cache key changes so clients receive the latest chat UI and sender", () => {
  assert.match(app, /chat\.js\?v=lokal-smart-chat-image-rewrite-8/);
});

test("chat sends only completed attachments and removes their composer previews while retaining retryable uploads", () => {
  assert.match(chat, /uploadedAttachments\.filter\(Boolean\)/);
  assert.match(chat, /clearSelectedImage\(\{preserveUploadedAttachments:true\}\)/);
  assert.match(chat, /payload\.attachment_ids=attachments\.map\(item=>item\.id\)/);
  assert.match(chat, /optimisticBubble\.append\(image\)/);
});
test("chat viewport follows the visual viewport and keeps the composer in the transcript flex layout", () => {
  assert.match(chat, /--lokal-chat-vv-top/);
  assert.match(chat, /--lokal-chat-vv-height/);
  assert.match(chat, /scrollChatToBottom/);
  assert.match(chat, /chat-compose-box\{position:relative!important;inset:auto!important/);
  assert.doesNotMatch(chat, /chat-compose-box\{position:fixed!important;left:10px!important/);
  assert.match(app, /document\.documentElement\.classList\.toggle\('lokal-chat-active',target==='chat'\)/);
});
test("chat vision requests are validated against Zharf model input modalities and send image parts before text", async () => {
  const api = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
  assert.match(api, /ZHARF_URL\s*\+\s*"\/models"/);
  assert.match(api, /input_modalities/);
  assert.match(api, /supportsImages/);
  assert.match(api, /imageDataUrls\.map\(\(imageDataUrl\) => \(\{ type: "image_url"/);
  assert.match(api, /imageDataUrls\.map\([\s\S]*?\{ type: "text", text: message \}/);
  assert.match(api, /\.download\(String\(item\.storage_path\)\)/);
  assert.match(api, /\.select\("id,conversation_id,storage_path,mime_type,original_filename,status,size_bytes"\)/);
  assert.match(api, /const userContent = imageDataUrls\.length/);
  assert.doesNotMatch(api, /imageSignedUrls/);
  assert.match(api, /bytesToBase64\(bytes\)/);
  assert.match(api, /data:/);
});