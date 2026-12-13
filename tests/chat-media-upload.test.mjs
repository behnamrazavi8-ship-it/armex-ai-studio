import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
const proxy = await readFile(new URL("../functions/api/armex-api.js", import.meta.url), "utf8");
const app = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("chat sends every selected image through one authenticated raw upload request", () => {
  assert.match(chat, /action:"chat_media_upload"/);
  assert.match(chat, /callArmexApi\(session,"\?"\+query\.toString\(\),file,\{raw:true\}\)/);
  assert.match(chat, /payload\.attachment_ids=attachments\.map\(item=>item\.id\)/);
  assert.doesNotMatch(chat, /inline_images|inlineImages|FileReader|data_url/);
});

test("one-step upload validates owner, conversation, MIME, size and image signature", () => {
  assert.match(api, /uploadChatMediaInOneRequest/);
  assert.match(api, /eq\("id", conversationId\)\.eq\("user_id", userId\)/);
  assert.match(api, /sizeBytes > CHAT_MEDIA_MAX_IMAGE_BYTES/);
  assert.match(api, /hasValidMediaSignature\(bytes, mimeType\)/);
  assert.match(api, /storage\.from\(CHAT_MEDIA_BUCKET\)\.upload\(/);
  assert.match(api, /completeChatMediaUpload\(db, userId, \{ attachment_id: attachmentId \}, cors\)/);
});

test("the raw upload route is dispatched before generic JSON parsing", () => {
  const route = api.indexOf('url.searchParams.get("action") === "chat_media_upload"');
  const genericPostHandler = api.indexOf("const parsed = await request.json()", route);
  assert.ok(route > 0 && genericPostHandler > route);
  assert.doesNotMatch(api, /inline_images|inlineImageData|chat_media_relay/);
});

test("same-origin Pages proxy streams the raw request body unchanged", () => {
  assert.match(proxy, /body: request\.method === "POST" \? request\.body : undefined/);
  assert.match(proxy, /headers\.set\("content-type", contentType\)/);
  assert.match(app, /body:raw\?body:JSON\.stringify\(body\)/);
});

test("chat module cache key changes so clients receive the rewritten sender", () => {
  assert.match(app, /chat\.js\?v=lokal-smart-chat-image-rewrite-1/);
});
