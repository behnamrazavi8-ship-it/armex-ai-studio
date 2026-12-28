import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, video, v2v, promptCss] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/video/zharf-video-studios.js", "utf8"),
  readFile("modules/video/zharf-v2v-studio.js", "utf8"),
  readFile("modules/prompt-lab/prompt-lab.css", "utf8"),
]);

test("studio navigation blurs stale editable focus so Android keyboard does not open on entry", () => {
  assert.match(html, /focused\.matches\?\.\('input,textarea,select,\[contenteditable="true"\]'\)/);
  assert.match(html, /focused\.blur\(\)/);
});

test("I2V resumes only the exact locally pending request, never an unrelated historical active job", () => {
  assert.match(video, /const matchingPending = pending\?\.requestId/);
  assert.match(video, /pending\?\.requestId && pendingAgeMs <= 15 \* 60 \* 1000 && matchingPending\?\.id/);
  assert.doesNotMatch(video, /const previous = pending\?\.requestId \? matchingPending : \(latestActive \|\| latestTerminal\)/);
  assert.match(video, /بررسی خودکار متوقف شد/);
});

test("I2V and T2V never display 100 percent before server completion", () => {
  assert.match(video, /const ceiling = job\?\.status === "completed" \|\| job\?\.status === "billing_review" \? 100 : 99/);
});

test("T2V historical videos are rendered only in the dedicated saved-videos panel", () => {
  assert.match(video, /Completed outputs belong only in the dedicated saved-videos panel/);
  assert.doesNotMatch(video, /showOutput\(config, restored\.job, previous\)/);
});

test("V2V does not automatically retry reconciliation for stale browser-only pending markers", () => {
  assert.match(v2v, /pendingAgeMs > 15 \* 60 \* 1000/);
  assert.match(v2v, /بررسی خودکار آن متوقف شد/);
});

test("Prompt Factory containers remain fluid and cannot impose a narrow fixed width", () => {
  assert.match(promptCss, /\.prompt-factory-shell[^\n]*width:100%/);
  assert.match(promptCss, /\.prompt-factory-layout\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test("Android keyboard opens only after a direct press on an editable field", () => {
  assert.match(html, /document\.addEventListener\('pointerdown'/);
  assert.match(html, /lastEditablePointerDownAt/);
  assert.match(html, /document\.addEventListener\('focusin'/);
  assert.match(html, /if\(!directlyTapped&&!keyboardNavigation\)/);
  assert.match(html, /target\.blur\(\)/);
});

test("Prompt Factory mobile layout resets the outer workspace grid, not only inner panels", () => {
  assert.match(promptCss, /body\.lokal-prompt-active #workspace-app \.app-layout\{[\s\S]*?display:block!important/);
  assert.match(promptCss, /grid-template-columns:minmax\(0,1fr\)!important/);
  assert.match(promptCss, /body\.lokal-prompt-active #workspace-app \.main/);
});


test("Prompt Factory recent-project cards cannot force horizontal overflow on mobile", () => {
  assert.match(promptCss, /#page-prompt \.factory-recent-item\{[\s\S]*?min-width:0/);
  assert.match(promptCss, /#page-prompt \.factory-recent-item\{[\s\S]*?overflow:hidden/);
  assert.match(promptCss, /#page-prompt \.factory-recent-item span\{[\s\S]*?white-space:normal/);
  assert.match(promptCss, /overflow-wrap:anywhere/);
});
