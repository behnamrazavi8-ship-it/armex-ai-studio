import test from "node:test";
import assert from "node:assert/strict";
import { isImageEditRequest } from "../modules/chat/image-edit-intent.mjs";

for (const phrase of [
  "یه خورده از میز فاصله بده",
  "بخاری رو کمی بزرگ‌تر کن",
  "پس‌زمینه رو سفید کن",
  "این دو عکس رو با هم ترکیب کن",
  "سوژه رو به سمت راست جابه‌جا کن",
  "نور تصویر رو روشن‌تر کن"
]) test("routes image edit: " + phrase, () => assert.equal(isImageEditRequest(phrase), true));

for (const phrase of [
  "این عکس چه چیزی رو نشون میده؟",
  "رنگ این بخاری چیه؟",
  "کیفیت این تصویر خوبه؟"
]) test("keeps image questions in vision chat: " + phrase, () => assert.equal(isImageEditRequest(phrase), false));


test("Smart Chat shows its welcome greeting only while the conversation is empty and explains Cloudflare safety rejection", async () => {
  const { readFile } = await import("node:fs/promises");
  const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
  assert.match(chat, /if\(!messages\?\.length\)[\s\S]*?سلام! من دستیار هوشمند LOKAL AI هستم/);
  assert.match(chat, /else messages\.forEach\(item=>\{/);
  assert.equal((chat.match(/سلام! من دستیار هوشمند LOKAL AI هستم/g) || []).length, 1);
  assert.match(chat, /CF_3030\|OUTPUT_FLAGGED\|PROVIDER_FLAGGED/);
  assert.match(chat, /این پیام لزوماً به معنی نامناسب بودن تصویر نیست/);
});
