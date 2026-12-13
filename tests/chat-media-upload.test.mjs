import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");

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

test("chat upload recovery checks server completion and never restarts a failed transfer automatically", () => {
  assert.match(chat, /ارتباط با فضای ذخیره‌سازی قطع شد/);
  assert.match(chat, /if\(recovered\)/);
  assert.match(chat, /تلاش خودکار دیگری انجام ندادم/);
  assert.doesNotMatch(chat, /ارتباط ناپایدار بود؛ یک‌بار دیگر/);
});

test("conversation history refresh does not block the first image upload", () => {
  assert.match(chat, /void loadChatHistoryList\(session\);/);
  assert.doesNotMatch(chat, /await loadChatHistoryList\(session\);\s*return activeChatConversationId/);
});
