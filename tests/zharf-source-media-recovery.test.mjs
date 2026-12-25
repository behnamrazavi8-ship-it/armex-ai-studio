import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const root = new URL("../", import.meta.url);
const [html, api, v2v, i2v] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("supabase/functions/armex-api/zharf-video-api.ts", root), "utf8"),
  readFile(new URL("modules/video/zharf-v2v-studio.js", root), "utf8"),
  readFile(new URL("modules/video/zharf-video-studios.js", root), "utf8"),
]);
test("Zharf recent recovery includes T2V, V2V, and I2V jobs while V2V sends prompt", () => {
  assert.match(api, /model, prompt, \.\.\.\(model === "grok-imagine-video-edit" \? \{ video_url: videoUrl \} : \{ video: videoUrl \}\)/);
  assert.doesNotMatch(api, /model, message: prompt, video: videoUrl/);
  assert.match(api, /return kind === "t2v" \|\| kind === "v2v" \|\| kind === "i2v";/);
  assert.match(i2v, /const t2vRecentJobs = recent\.jobs\.filter/);
  assert.match(i2v, /const imageJobs = recent\.jobs\.filter/);
  assert.match(i2v, /const matchingPending = pending\?\.requestId/);
});
test("V2V shows the source video and its top-down processing overlay", () => {
  assert.match(html, /id="zharf-v2v-preview"/);
  assert.match(html, /id="zharf-v2v-preview-player"/);
  assert.match(html, /id="zharf-v2v-processing-overlay"/);
  assert.match(v2v, /const setMediaProcessing =/);
  assert.match(v2v, /progressFromServerStage/);
  assert.match(v2v, /\?action=zharf_video_recent/);
  assert.match(v2v, /withTimeout\(callArmexApi/);
  assert.match(v2v, /job\.request_id === pending\.requestId/);
  assert.match(v2v, /VERIFIED_PROMPT_EDIT_MODEL_IDS/);
  assert.match(v2v, /finishConfirmedTerminal/);
  assert.match(v2v, /refund_confirmed !== true/);
  assert.match(v2v, /فعلاً مدل تأییدشده‌ای برای ویرایش واقعی ویدئو/);
  assert.match(v2v, /قیمت نهایی پس از تأیید مدل نمایش داده می‌شود/);
  assert.match(v2v, /قیمت نهایی · /);
  assert.doesNotMatch(v2v, /قیمت تأمین‌کننده|قیمت ژرف|هزینهٔ ژرف/);
});
test("I2V shows the source image and prevents duplicate pending submissions", () => {
  assert.match(html, /id="zharf-i2v-preview"/);
  assert.match(html, /id="zharf-i2v-processing-overlay"/);
  assert.match(i2v, /const setMediaProcessing = \(config, active/);
  assert.match(i2v, /const pending = readPending\(session\.user\.id, "i2v"\)/);
  assert.match(i2v, /withTimeout\(callArmexApi/);
  assert.match(i2v, /const matchingPending = pending\?\.requestId/);
  assert.match(i2v, /\?action=zharf_video_recent/);
  assert.match(i2v, /سامانه در حال ساخت ویدئو است/);
});
test("processing effect advances top-down only from server-reported stages and has no looping scan", () => {
  assert.doesNotMatch(html, /@keyframes zharf-source-scan/);
  assert.doesNotMatch(html, /is-indeterminate \\.zharf-media-processing-overlay/);
  assert.match(v2v, /progressFromServerStage/);
  assert.match(i2v, /progressFromServerStage/);
  assert.match(v2v, /recoverPendingRequest/);
  assert.match(i2v, /recoverPendingJob/);
  assert.match(html, /id="zharf-i2v-pick-image"[^>]*>ارسال تصویر/);
  assert.match(i2v, /config.pickImage/);
  const section = html.slice(html.indexOf('id="page-video-to-video"'), html.indexOf('id="page-text-to-video"'));
  assert.doesNotMatch(section, /id="zharf-v2v-progress"/);
  assert.doesNotMatch(section, /id="zharf-i2v-progress"/);
});

// Regression coverage: the media reveal follows server lifecycle milestones, never a looping scan.
