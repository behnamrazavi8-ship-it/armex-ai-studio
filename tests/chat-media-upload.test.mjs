import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
const app = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("chat image uploads use the canonical Supabase host, visible progress, and a bounded timeout", () => {
  assert.match(chat, /object\/upload\/sign\//);
  assert.match(chat, /xhr\.open\("PUT",endpoint,true\)/);
  assert.match(chat, /xhr\.upload\.onprogress/);
  assert.match(chat, /xhr\.timeout=45000/);
  assert.match(chat, /xhr\.ontimeout/);
  assert.match(chat, /xhr\.onerror/);
  assert.match(chat, /const storageUrl=configuredStorageUrl/);
  assert.doesNotMatch(chat, /parsed\.hostname\.replace/);
});

test("chat uploads prepare, transfer, and finalize multiple images concurrently", () => {
  assert.match(chat, /await Promise\.all\(pending\.map\(async item=>\{/);
  assert.match(chat, /action:"create_media_upload"/);
  assert.match(chat, /action:"complete_media_upload"/);
  assert.match(chat, /uploadedAttachments=completedAttachments\.slice\(\)/);
});

test("chat upload recovery reconciles direct Storage completion before using the authenticated API relay", () => {
  assert.match(chat, /ارتباط با فضای ذخیره‌سازی قطع شد/);
  assert.match(chat, /if\(!recovered\)/);
  assert.match(chat, /chat_media_relay/);
  assert.match(chat, /relayChatMediaWithApi\(session,init,file\)/);
  assert.doesNotMatch(chat, /ارتباط ناپایدار بود؛ یک‌بار دیگر/);
});

test("raw API relay sends the image bytes without JSON encoding", () => {
  assert.match(app, /options\?\.raw===true/);
  assert.match(app, /body:raw\?body:JSON\.stringify\(body\)/);
  assert.match(chat, /file,\{raw:true\}/);
});

test("server relay is authenticated, owner-scoped, image-only, size-checked and signature-checked", () => {
  assert.match(api, /createSupabaseContext\(request, \{ auth: "user" \}\)/);
  assert.match(api, /action.*chat_media_relay/);
  assert.match(api, /\.eq\("id", attachmentId\)\.eq\("user_id", userId\)/);
  assert.match(api, /mediaType\.kind !== "image"/);
  assert.match(api, /CHAT_MEDIA_MAX_IMAGE_BYTES/);
  assert.match(api, /hasValidMediaSignature\(bytes, String\(attachment\.mime_type\)\)/);
  assert.match(api, /\.upload\([\s\S]*?upsert: false/);
  assert.match(api, /completeChatMediaUpload\(db, userId, \{ attachment_id: attachmentId \}, cors\)/);
});

test("conversation history refresh does not block the first image upload", () => {
  assert.match(chat, /void loadChatHistoryList\(session\);/);
  assert.doesNotMatch(chat, /await loadChatHistoryList\(session\);\s*return activeChatConversationId/);
});
