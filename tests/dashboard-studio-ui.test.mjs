import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, moduleSource, styles] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.js", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.css", "utf8"),
]);

test("dashboard loads its themed creative studio module", () => {
  assert.match(html, /dashboard-studio\.css/);
  assert.match(html, /initDashboardStudio\(\{supabase,callArmexApi\}\)/);
  assert.match(moduleSource, /lokal-video-wall/);
});

test("dashboard uses an AI video wall instead of icon navigation cards", () => {
  assert.match(moduleSource, /lokal-video-grid/);
  assert.match(moduleSource, /lokal-video-tile/);
  assert.doesNotMatch(moduleSource, /lokal-hub-card|data-open-studio|lokal-studio-icon/);
  assert.match(moduleSource, /\?action=alpha_video_history/);
  assert.match(moduleSource, /showcaseVideos/);
  assert.match(moduleSource, /cdn\\.openai\\.com\\/sora\\/videos/);
  assert.match(moduleSource, /renderVideos\(showcaseVideos\)/);
});

test("video tiles use both rectangular and square aspect ratios", () => {
  assert.match(styles, /\.lokal-video-tile\.is-wide\{grid-column:span 8;aspect-ratio:16\/9\}/);
  assert.match(styles, /\.lokal-video-tile\.is-square\{grid-column:span 4;aspect-ratio:1\/1\}/);
  assert.match(styles, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test("video wall displays completed private history and opens a playable viewer", () => {
  assert.match(moduleSource, /supabase\.auth\.getSession/);
  assert.match(moduleSource, /item\.video_url/);
  assert.match(moduleSource, /item\.status/);
  assert.match(moduleSource, /controls/);
  assert.match(moduleSource, /playsInline/);
  assert.match(moduleSource, /aria-modal="true"/);
});

test("video URLs are restricted to HTTPS or same-origin sources", () => {
  assert.match(moduleSource, /url\.protocol==="https:"\|\|url\.origin===location\.origin/);
});

test("dashboard video wall keeps the charcoal and copper theme and supports mobile", () => {
  assert.match(styles, /#171c22|#090d11/);
  assert.match(styles, /#ff9a74/);
  assert.match(styles, /@media\(max-width:760px\)/);
  assert.match(styles, /backdrop-filter:blur/);
});
