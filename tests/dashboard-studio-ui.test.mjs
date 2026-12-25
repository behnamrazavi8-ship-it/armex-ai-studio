import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, moduleSource, styles, videoModuleSource] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.js", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.css", "utf8"),
  readFile("modules/video/video-studio.js", "utf8"),
]);

test("public homepage retains separate Chat, Image, Prompt, Sound, and Video destinations", () => {
  const publicFeatures = html.slice(html.indexOf('<section class="section" id="features">'), html.indexOf('<section class="section" id="studios">'));
  for (const page of ["chat", "image", "prompt", "sound-studio", "video"]) {
    assert.match(publicFeatures, new RegExp('data-page="' + page + '"'));
  }
  assert.match(html, /initSoundStudio/);
  assert.match(html, /id="page-sound-studio"/);
});

test("workspace dashboard keeps exactly the four video studios and their destinations", () => {
  const dashboardHome = html.slice(html.indexOf('<section class="page active" id="page-home">'), html.indexOf('<section class="page" id="page-sound-studio">'));
  assert.equal((dashboardHome.match(/class="app-tool video-tool/g) || []).length, 4);
  for (const tool of ["wan22", "i2v", "v2v", "t2v"]) assert.match(dashboardHome, new RegExp('data-video-tool="' + tool + '"'));
  assert.match(html, /id="page-video-to-video"/);
  assert.match(html, /id="page-image-to-video"/);
  assert.match(html, /id="page-text-to-video"/);
  assert.match(html, /document\.querySelectorAll\("#page-home \.video-tool\[data-page\]"\)/);
});

test("dashboard dropdown sample galleries are removed while the hero background video remains", () => {
  assert.match(moduleSource, /Dashboard dropdown video galleries are intentionally disabled/);
  assert.match(moduleSource, /const hero = document\.querySelector\("\.hero-robot-video"\)/);
  assert.doesNotMatch(moduleSource, /renderVideos|curatedVideoIds|staticVideoUrl|allGrids|landscapeGrids|portraitGrids|tile=document\.createElement/);
  assert.doesNotMatch(html, /data-preview-for=/);
  assert.match(html, /class="hero-robot-video"/);
  assert.match(html, /hero-robot-video" src="\.\/assets\/lokal-curated-videos\//);
});

test("dashboard hero video is not sourced from generated video history or a delayed API request", () => {
  assert.match(moduleSource, /const heroId = "[0-9a-f-]{36}"/);
  assert.match(moduleSource, /hero\.src = "\/assets\/lokal-curated-videos\/" \+ heroId \+ "\.mp4"/);
  assert.doesNotMatch(moduleSource, /alpha_video_history|lokal:video-generation-completed|\/api\/armex-api|apikey|signedAt/);
});

test("dashboard navigation and authentication controls remain functional", () => {
  assert.match(html, /document\.querySelectorAll\('\[data-page\]:not\(\.feature\)'\)\.forEach/);
  assert.match(html, /window\.addEventListener\('lokal:require-auth',event=>/);
  assert.match(html, /authForm\.hidden=Boolean\(activeSession\?\.user\)/);
});

test("Studio Video history continues to provide playable video output", () => {
  assert.match(videoModuleSource, /video\.controls = true/);
  assert.match(videoModuleSource, /ویدئوی ساخته‌شده/);
  assert.match(html, /id="zharf-v2v-output"/);
  assert.match(html, /id="zharf-i2v-output"/);
});

test("dashboard stylesheet retains horizontal tool navigation without gallery tiles", () => {
  assert.match(styles, /overflow-x:auto/);
  assert.doesNotMatch(styles, /lokal-video-tile--landscape|lokal-video-tile--portrait/);
});
