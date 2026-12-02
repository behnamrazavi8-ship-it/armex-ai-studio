import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, moduleSource, styles] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.js", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.css", "utf8"),
]);

test("dashboard loads its own themed creative studio module", () => {
  assert.match(html, /dashboard-studio\.css/);
  assert.match(html, /initDashboardStudio\(\{supabase,callArmexApi\}\)/);
  assert.match(moduleSource, /lokal-creative-hub/);
});

test("dashboard exposes four internal studio windows", () => {
  for (const windowName of ["templates", "inspiration", "director", "recent"]) {
    assert.ok(moduleSource.includes('data-open-studio="' + windowName + '"') ||
      moduleSource.includes('kind==="' + windowName + '"') ||
      moduleSource.includes('kind === "' + windowName + '"'),
      "missing dashboard window: " + windowName);
  }
  assert.match(moduleSource, /role="dialog"/);
  assert.match(moduleSource, /aria-modal="true"/);
});

test("templates route into the existing image prompt and video studio controls", () => {
  assert.match(moduleSource, /#idea/);
  assert.match(moduleSource, /#contentType/);
  assert.match(moduleSource, /#video-prompt/);
  assert.match(moduleSource, /lokalShowPage/);
});

test("director controls are disclosed as prompt guidance, not unsupported API parameters", () => {
  assert.match(moduleSource, /پارامتر مستقل دوربین یا لنز در API نیستند/);
  assert.match(moduleSource, /#video-prompt/);
});

test("recent window reads authenticated private image and video history plus cloud projects", () => {
  assert.match(moduleSource, /lokal_user_projects/);
  assert.match(moduleSource, /\?action=images/);
  assert.match(moduleSource, /\?action=alpha_video_history/);
  assert.match(moduleSource, /supabase\.auth\.getSession/);
});

test("dashboard window styling follows the existing charcoal and copper theme responsively", () => {
  assert.match(styles, /#171c22/);
  assert.match(styles, /#ff9a74/);
  assert.match(styles, /@media\(max-width:760px\)/);
  assert.match(styles, /backdrop-filter:blur/);
});
