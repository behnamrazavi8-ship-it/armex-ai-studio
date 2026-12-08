import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, moduleSource, styles, videoModuleSource] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.js", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.css", "utf8"),
  readFile("modules/video/video-studio.js", "utf8"),
]);

test("dashboard loads its visual-only video wall module", () => {
  assert.match(html, /dashboard-studio\.css/);
  assert.match(html, /initDashboardStudio\(\{supabase,callArmexApi\}\)/);
  assert.match(moduleSource, /lokal-video-wall/);
});

test("video wall contains only video tiles with no visible copy or Sora showcase", () => {
  assert.match(moduleSource, /lokal-video-grid/);
  assert.match(moduleSource, /lokal-video-tile/);
  assert.match(moduleSource, /\?action=alpha_video_history/);
  assert.doesNotMatch(moduleSource, /showcaseVideos|cdn\.openai\.com|sora|caption|eyebrow|به‌روزرسانی|نمونه‌های/);
  assert.doesNotMatch(styles, /lokal-video-tile-caption|lokal-video-credit|lokal-video-wall-head/);
});

test("workspace dashboard is a dedicated Video Studio hub with preserved WAN 2.2 and direct video-mode destinations", () => {
  assert.match(html, /Video Studio · ابزارهای ویدئویی/);
  assert.match(html, /data-video-tool="wan22"/);
  assert.match(html, /data-video-tool="i2v"/);
  assert.match(html, /data-video-tool="v2v"/);
  assert.match(html, /data-video-tool="t2v"/);
  assert.match(html, /class="app-tool video-tool video-tool--wide"[^>]*data-video-tool="i2v"/);
  assert.match(html, /id="page-video-to-video"/);
  assert.match(html, /id="page-text-to-video"/);
  assert.match(html, /data-page="video-to-video"/);
  assert.match(html, /data-page="text-to-video"/);
  assert.match(html, /موتور تولید T2V هنوز به سرویس LOKAL AI متصل نشده است/);
  assert.match(styles, /video-tool--wide/);
});
test("dashboard gallery derives real video shape and displays square videos in vertical frames", () => {
  assert.match(moduleSource, /video\.videoWidth/);
  assert.match(moduleSource, /video\.videoHeight/);
  assert.match(moduleSource, /ratio>1\.12\?"is-wide":ratio<0\.88\?"is-tall":"is-square"/);
  assert.match(styles, /\.lokal-video-tile\.is-wide\{grid-column:span 8;aspect-ratio:16\/9\}/);
  assert.match(styles, /\.lokal-video-tile\.is-square\{grid-column:span 4;aspect-ratio:9\/16\}/);
  assert.match(styles, /\.lokal-video-tile\.is-tall\{grid-column:span 4;aspect-ratio:9\/16\}/);
  assert.match(styles, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test("completed AI video jobs render as autoplaying muted looping previews", () => {
  assert.match(moduleSource, /supabase\.auth\.getSession/);
  assert.match(moduleSource, /item\.video_url/);
  assert.match(moduleSource, /item\.status/);
  assert.match(moduleSource, /autoplay=true/);
  assert.match(moduleSource, /muted=true/);
  assert.match(moduleSource, /loop=true/);
  assert.match(moduleSource, /controls autoplay playsinline/);
  assert.match(moduleSource, /lokal:video-generation-completed/);
  assert.match(moduleSource, /window\.addEventListener\("lokal:video-generation-completed"/);
});

test("video URLs are restricted to HTTPS or same-origin sources", () => {
  assert.match(moduleSource, /url\.protocol==="https:"\|\|url\.origin===location\.origin/);
});

test("video wall keeps the charcoal and copper theme and supports mobile", () => {
  assert.match(styles, /#090d11/);
  assert.match(styles, /#ff9a74/);
  assert.match(styles, /@media\(max-width:760px\)/);
  assert.match(styles, /backdrop-filter:blur/);
});

test("all dashboard video entry points open the connected Alpha video studio", () => {
  const routes = html.match(/showPage\('video'\)/g) || [];
  assert.equal(routes.length, 3, "tool click, delegated click, and mobile pointer routes open video studio");
  assert.doesNotMatch(html, /Prompt Lab برای آماده‌سازی پرامپت ویدئو باز شد\. تولید خودکار ویدئو هنوز فعال نیست/);
  assert.match(html, /initVideoStudio\(\{\s*supabase,\s*callArmexApi,\s*loadWalletBalance\s*\}\)/);
});


test("Video Studio uploads the selected image through the same-origin proxy before finalizing", () => {
  assert.match(videoModuleSource, /fetch\("\/api\/video-image-upload"/);
  assert.match(videoModuleSource, /"x-lokal-upload-bucket": reservation\.bucket/);
  assert.match(videoModuleSource, /"x-lokal-upload-path": reservation\.path/);
  assert.match(videoModuleSource, /"x-lokal-upload-token": reservation\.token/);
  assert.match(videoModuleSource, /"x-lokal-upload-size": String\(file\.size\)/);
  assert.match(videoModuleSource, /body: file/);
  assert.match(videoModuleSource, /action: "complete_media_upload"/);
  assert.doesNotMatch(videoModuleSource, /storage\.from\(reservation\.bucket\)\.uploadToSignedUrl/);
});
