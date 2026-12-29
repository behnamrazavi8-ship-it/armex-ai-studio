import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const root = new URL("../", import.meta.url);
const [html, api, v2v, i2v, catalog] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("supabase/functions/armex-api/zharf-video-api.ts", root), "utf8"),
  readFile(new URL("modules/video/zharf-v2v-studio.js", root), "utf8"),
  readFile(new URL("modules/video/zharf-video-studios.js", root), "utf8"),
  readFile(new URL("supabase/functions/_shared/zharf-video-catalog.js", root), "utf8"),
]);
test("Zharf recent recovery includes T2V, V2V, and I2V jobs while V2V sends prompt", () => {
  assert.match(api, /buildV2VProviderPayload\(/);
  assert.match(api, /const providerPrompt = prompt;/);
  assert.doesNotMatch(api, /model, message: prompt, video: videoUrl/);
  assert.match(api, /if \(kind !== "t2v" && kind !== "v2v" && kind !== "i2v"\) return \[\]/);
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
  assert.match(i2v, /جزئیات خطا: /);
  assert.match(i2v, /withTimeout\(callArmexApi/);
  assert.match(i2v, /const matchingPending = pending\?\.requestId/);
  assert.match(i2v, /\?action=zharf_video_recent/);
  assert.match(i2v, /سامانه در حال ساخت ویدئو است/);
});
test("I2V and V2V use real reported progress and an indeterminate top-down scan when the provider has no percentage", () => {
  assert.match(v2v, /const progressFromServerStage = \(job\) =>/);
  assert.match(v2v, /return null;/);
  assert.doesNotMatch(v2v, /provider_processing:\s*45|provider_ready:\s*68|downloading:\s*82/);
  assert.match(v2v, /progressStageMessage/);
  assert.match(v2v, /setTimeout\(resolve, 8000\)/);
  assert.match(v2v, /پیشرفت واقعی/);
  assert.match(html, /transition:inset \.8s cubic-bezier/);
  assert.match(html, /is-indeterminate \.zharf-media-processing-overlay::after/);
  assert.match(html, /@keyframes lokal-source-scan-down/);
  assert.match(html, /#page-video-to-video \.zharf-video-output-visual[^}]*max-width:560px/);
  assert.match(html, /#page-video-to-video \.zharf-video-output-player[^}]*max-height:min\(52vh,360px\)/);
  assert.match(i2v, /progressFromServerStage/);
  assert.match(i2v, /const reported = job\?\.progress_percent/);
  assert.doesNotMatch(i2v, /provider_processing:\s*45|provider_ready:\s*68|downloading:\s*82/);
  assert.match(i2v, /renderSavedVideoHistory\(config, imageJobs\)/);
  assert.match(i2v, /renderSavedVideoHistory\(config, imageJobs\)/);
  assert.match(i2v, /preview\.classList\.toggle\("is-indeterminate", active && !hasRealProgress\)/);
  assert.match(i2v, /A provider stage is not a percentage/);
  assert.doesNotMatch(i2v, /processingReveal|i2vProviderProcessingStartedAt|stageReveal/);
  assert.match(v2v, /is-progress-active/);
  assert.match(v2v, /is-indeterminate/);
  assert.doesNotMatch(v2v, /provider_processing:22/);
  assert.match(html, /is-indeterminate \.zharf-media-processing-overlay::after/);
  assert.match(i2v, /: stageMessageWithProgress;/);
  assert.doesNotMatch(i2v, /: stageMessageWithProgress;\s*const statusMessage[\s\S]{0,80}: stageMessageWithProgress;/);
  assert.match(html, /#page-image-to-video \.zharf-video-output-player[^}]*object-fit:contain/);
  assert.match(html, /#page-image-to-video \.zharf-video-output-player[^}]*max-height:min\(52vh,360px\)/);
  assert.match(v2v, /recoverPendingRequest/);
  assert.match(i2v, /recoverPendingJob/);
  assert.match(html, /id="zharf-i2v-pick-image"[^>]*>ارسال تصویر/);
  assert.match(i2v, /config.pickImage/);
  const section = html.slice(html.indexOf('id="page-video-to-video"'), html.indexOf('id="page-text-to-video"'));
  assert.doesNotMatch(section, /id="zharf-v2v-progress"/);
  assert.doesNotMatch(section, /id="zharf-i2v-progress"/);
});

// Regression coverage: source previews reveal from top to bottom by actual lifecycle stage; no looping scan.

test("V2V recent history returns signed private output links and renders saved completed jobs", () => {
  assert.match(api, /output_storage_path,output_mime_type/);
  assert.match(api, /createSignedUrl\(job\.output_storage_path, 3600\)/);
  assert.match(api, /video_url: signed\.error \? null : signed\.data\?\.signedUrl \|\| null/);
  assert.match(api, /prompt: row\.prompt/);
  assert.match(v2v, /const renderRecentHistory = \(jobs\) =>/);
  assert.match(v2v, /job\.mode === "v2v"/);
  assert.match(api, /mode: kind/);
  assert.match(catalog, /HISTORICAL_V2V_MODEL_IDS/);
  assert.match(catalog, /"gemini-omni-flash-1-1-video-edit"/);
  assert.match(v2v, /const loadRecentHistory = async \(session\) =>/);
  assert.match(v2v, /await loadRecentHistory\(session\)/);
  assert.match(html, /ویدئوهای ذخیره‌شده/);
  assert.doesNotMatch(v2v, /const latestSaved = recent\.jobs\.find/);
  assert.doesNotMatch(v2v, /showOutput\(latestSaved\)/);
  assert.doesNotMatch(v2v, /پخش \/ دانلود/);
});

test("I2V and V2V keep saved videos in a dedicated panel below the unchanged generation panel", () => {
  assert.match(html, /id="zharf-i2v-history-list"/);
  assert.match(html, /id="zharf-v2v-history-list"/);
  assert.match(i2v, /const renderSavedVideoHistory = \(config, jobs\) =>/);
  assert.match(i2v, /zharf-i2v-history-list/);
  assert.doesNotMatch(i2v, /آخرین ویدئوی ذخیره‌شده به‌صورت خودکار در پنجرهٔ نتیجه/);
  assert.match(v2v, /const renderRecentHistory = \(jobs\) =>/);
  assert.match(v2v, /savedVideos: "#zharf-v2v-history-list"/);
  assert.doesNotMatch(v2v, /output\.insertAdjacentElement\("afterend", section\)/);
  assert.doesNotMatch(v2v, /showOutput\(latestSaved\)/);
  assert.match(i2v, /zharf-saved-video-player/);
  assert.match(v2v, /zharf-saved-video-player/);
});
test("I2V progress message fallback has no self-reference and canceled provider jobs are described accurately", () => {
  assert.match(i2v, /: stageMessageWithProgress;/);
  assert.doesNotMatch(i2v, /: stageMessageWithProgress;\s*const statusMessage[\s\S]{0,80}: stageMessageWithProgress;/);
  assert.match(v2v, /سرویس‌دهنده درخواست ویرایش را متوقف کرد/);
  assert.match(i2v, /سرویس‌دهنده درخواست تولید را متوقف کرد/);
  assert.doesNotMatch(html, /v2v-processing-scan/);
});
test("V2V provider payload uses only active models' documented source-video fields", async () => {
  const catalog = await readFile(new URL("supabase/functions/_shared/zharf-video-catalog.js", root), "utf8");
  assert.match(api, /buildV2VProviderPayload\(/);
  const activeV2V = catalog.slice(catalog.indexOf("export const V2V_MODEL_IDS"), catalog.indexOf("export const HISTORICAL_V2V_MODEL_IDS"));
  for (const id of ["gemini-omni-flash-1-1-video-edit", "seedance-2-5-video-edit", "grok-imagine-video-edit", "flux-video-edit"]) {
    assert.ok(activeV2V.includes(`"${id}"`));
  }
  assert.ok(catalog.includes('modelId !== "grok-imagine-video-edit"'));
  assert.match(catalog, /video: videoUrl/);
  assert.match(catalog, /video_url: videoUrl/);
  assert.match(catalog, /"gemini-omni-flash-1-1-video-edit": \{ min: null, max: 10 \}/);
  assert.match(catalog, /"seedance-2-5-video-edit": \{ min: 4, max: 30 \}/);
  assert.match(api, /const providerPrompt = prompt;/);
});

test("reopening I2V and V2V clears only the transient result slot; saved history remains in its own panel", () => {
  assert.match(i2v, /if \(type === "i2v"\) \{ const output = \$\(config\.output\); if \(output\) output\.replaceChildren\(\); \}/);
  assert.match(v2v, /const output = \$\(ui\.output\); if \(output\) output\.replaceChildren\(\);/);
  assert.match(html, /id="zharf-i2v-history-list"/);
  assert.match(html, /id="zharf-v2v-history-list"/);
});
