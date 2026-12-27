import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("T2V has a dedicated saved-video panel separate from the current generation output", async () => {
  const html = await read("index.html");
  assert.match(html, /id="zharf-t2v-history"/);
  assert.match(html, /id="zharf-t2v-history-list"/);
  assert.match(html, /خروجی‌های قبلی متن‌به‌ویدئو/);
});

test("T2V saved history keeps completed jobs and does not replace the current output", async () => {
  const studio = await read("modules/video/zharf-video-studios.js");
  assert.match(studio, /const isT2V = config === studios\.t2v/);
  assert.match(studio, /const modelFamily = isT2V \? "text-to-video" : "image-to-video"/);
  assert.match(studio, /String\(job\.model \|\| ""\)\.includes\(modelFamily\)/);
  assert.match(studio, /\["completed", "billing_review"\]\.includes\(job\.status\)/);
  assert.match(studio, /renderSavedVideoHistory\(config, t2vRecentJobs\)/);
});

test("newly completed T2V jobs refresh the saved-video panel", async () => {
  const studio = await read("modules/video/zharf-video-studios.js");
  assert.match(studio, /type === "i2v" \|\| type === "t2v"\) await refreshSavedVideoHistory\(config, session\)/);
});

test("saved Zharf video history includes completed outputs beyond 30 days and protects them from recent failures", async () => {
  const api = await read("supabase/functions/armex-api/zharf-video-api.ts");
  const history = api.slice(api.indexOf('if (action === "zharf_video_recent")'), api.indexOf('if (action === "zharf_video_active")'));
  assert.match(history, /savedResult, recentResult/);
  assert.match(history, /\.in\("status", \["completed", "billing_review"\]\)/);
  assert.match(history, /\.limit\(500\)/);
  assert.match(history, /\.gte\("created_at", since\)/);
  assert.match(history, /\.in\("status", \["submitting", "submission_unknown", "processing", "failed", "canceled", "expired"\]\)/);
  assert.match(history, /uniqueRows/);
  assert.match(history, /mode: kind/);
  assert.doesNotMatch(history, /\.slice\(0, 50\)/);
  const savedQuery = history.slice(history.indexOf('.in("status", ["completed", "billing_review"])'), history.indexOf(".limit(500)"));
  assert.doesNotMatch(savedQuery, /\.gte\("created_at", since\)/);
});
