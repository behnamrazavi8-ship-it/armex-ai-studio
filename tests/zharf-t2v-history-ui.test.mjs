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
