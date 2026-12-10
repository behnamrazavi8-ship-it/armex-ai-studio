import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, moduleSource, styles, videoModuleSource, zharfModuleSource] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.js", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.css", "utf8"),
  readFile("modules/video/video-studio.js", "utf8"),
  readFile("modules/video/zharf-video-studios.js", "utf8"),
]);

test("dashboard loads its visual-only video wall module", () => {
  assert.match(html, /dashboard-studio\.css/);
  assert.match(html, /initDashboardStudio\(\{supabase,callArmexApi,publicApiKey:config\.supabaseAnonKey\}\)/);
  assert.match(moduleSource, /lokal-video-wall/);
});

test("video wall contains only video tiles with no visible copy or Sora showcase", () => {
  assert.match(moduleSource, /lokal-video-grid/);
  assert.match(moduleSource, /provisionalGrid\.closest\("\.lokal-tool-preview"\)\.hidden=false/);
  assert.match(moduleSource, /preview\.hidden=grid\.children\.length===0/);
  assert.match(moduleSource, /lokal-video-tile/);
  assert.match(moduleSource, /\?action=alpha_video_history/);
  assert.doesNotMatch(moduleSource, /showcaseVideos|cdn\.openai\.com|sora|caption|eyebrow|به‌روزرسانی|نمونه‌های/);
  assert.doesNotMatch(styles, /lokal-video-tile-caption|lokal-video-credit|lokal-video-wall-head/);
});

test("workspace dashboard is a dedicated Video Studio hub with preserved WAN 2.2 and direct video-mode destinations", () => {
  assert.match(html, /Video Studio · ابزارهای ویدئویی/);
  assert.match(html, /data-video-tool="wan22"/);
  assert.match(html, /data-video-tool="i2v"/);
  assert.match(html, /data-page="image-to-video" data-video-tool="i2v"/);
  assert.match(html, /data-video-tool="v2v"/);
  assert.match(html, /data-video-tool="t2v"/);
  assert.match(html, /class="app-tool video-tool video-tool--wide"[^>]*data-video-tool="i2v"/);
  assert.match(html, /id="page-video-to-video"/);
  assert.match(html, /id="page-text-to-video"/);
  assert.match(html, /data-page="video-to-video"/);
  assert.match(html, /data-page="text-to-video"/);
  assert.match(html, /ZHARF VIDEO STUDIO · I2V/);
  assert.match(html, /ZHARF VIDEO STUDIO · T2V/);
  assert.match(html, /data-zharf-studio="i2v"/);
  assert.match(html, /data-zharf-studio="t2v"/);
  assert.match(styles, /video-tool--wide/);
});
test("dashboard video galleries are attached to all four original tool cards by orientation", () => {
  assert.ok(moduleSource.includes("landscapeGrids"));
  assert.ok(moduleSource.includes("portraitGrids"));
  assert.ok(moduleSource.includes('const grids=isLandscape?landscapeGrids:portraitGrids'));
  assert.ok(moduleSource.includes("placeTile(tile,video.videoWidth/video.videoHeight>1.12)"));
  assert.ok(moduleSource.includes("allGrids[index%allGrids.length]"));
  for (const tool of ["wan22", "i2v", "v2v", "t2v"]) {
    assert.ok(html.includes(`data-preview-for="${tool}"`));
    assert.ok(moduleSource.includes(`data-preview-for="${tool}"`));
  }
  assert.ok(moduleSource.includes('video.addEventListener("loadedmetadata"'));
  assert.ok(moduleSource.includes('video.src=tile.dataset.videoUrl'));
  assert.match(styles, /lokal-video-tile--landscape/);
  assert.match(styles, /lokal-video-tile--portrait/);
  assert.match(styles, /overflow-x:auto/);
  assert.match(styles, /object-fit:contain/);
});

test("completed AI video jobs render as autoplaying muted looping previews", () => {
  assert.match(moduleSource, /supabase\.auth\.getSession/);
  assert.match(moduleSource, /item\.video_url/);
  assert.match(moduleSource, /item\.status/);
  assert.match(moduleSource, /video\.muted=true/);
  assert.match(moduleSource, /video\.loop=true/);
  assert.match(moduleSource, /observer\.observe\(tile\)/);
  assert.match(moduleSource, /maxConcurrentVideoLoads=2/);
  assert.match(moduleSource, /pumpVideoLoads/);
  assert.match(moduleSource, /rootMargin:"80px"/);
  assert.match(moduleSource, /syncPreviewPlayback/);
  assert.match(moduleSource, /video\.preload="none"/);
  assert.match(moduleSource, /entry\.isIntersecting/);
  assert.match(moduleSource, /controls autoplay playsinline/);
  assert.match(moduleSource, /lokal:video-generation-completed/);
  assert.match(moduleSource, /window\.addEventListener\("lokal:video-generation-completed"/);
});

test("the dashboard keeps its static artwork and never reuses a history video as its hero", () => {
  assert.match(html, /class="art-city-photo dashboard-robot-fallback"/);
  assert.doesNotMatch(html, /dashboard-robot-video/);
  assert.doesNotMatch(moduleSource, /dashboard-robot-video|heroVideoAssigned/);
});

test("dashboard video history reloads after authentication is restored or sign-in completes", () => {
  assert.match(moduleSource, /supabase\.auth\.onAuthStateChange/);
  assert.match(moduleSource, /INITIAL_SESSION/);
  assert.match(moduleSource, /SIGNED_IN/);
  assert.match(moduleSource, /visibilitychange/);
  assert.match(moduleSource, /result\?\.success!==true/);
});

test("dashboard video previews remain visible after sign-out and when no session is available", () => {
  assert.match(moduleSource, /if\(!session\)return/);
  assert.match(moduleSource, /event==="SIGNED_OUT"[\s\S]*?No in-flight gallery refresh/);
  assert.doesNotMatch(moduleSource, /if\(!session\)\{[^}]*replaceChildren/);
  assert.doesNotMatch(moduleSource, /event==="SIGNED_OUT"[\s\S]*?replaceChildren/);
  assert.match(moduleSource, /allGrids\.forEach/);
  assert.match(moduleSource, /if\(loadPromise\)return loadPromise/);
  assert.match(moduleSource, /lastHistoryLoadAt<30000/);
});

test("video URLs are restricted to HTTPS or same-origin sources", () => {
  assert.match(moduleSource, /url\.protocol==="https:"\|\|url\.origin===location\.origin/);
});

test("public hero is full-bleed and all four dashboard tools retain their own video galleries", () => {
  assert.match(html, /class="hero-desktop-panel" aria-label="ویدیوی سینمایی ربات LOKAL AI"><video class="hero-robot-video" muted autoplay loop playsinline/);
  assert.doesNotMatch(html, /<h2>فضای خلاقیت تو، یک‌جا<\/h2>/);
  assert.ok(html.includes('class="video-tool-unit video-tool-unit--wide"><button class="app-tool video-tool video-tool--wide" data-page="image-to-video" data-video-tool="i2v"'));
  for (const tool of ["wan22", "i2v", "v2v", "t2v"]) assert.ok(html.includes(`data-preview-for="${tool}"`));
  assert.ok(moduleSource.includes('const hero=document.querySelector(".hero-robot-video")'));
  assert.ok(moduleSource.includes('/api/armex-api?action=public_lokal_hero_video'));
  assert.ok(moduleSource.includes('publicApiKey.startsWith("sb_publishable_")'));
  assert.ok(moduleSource.includes('headers:{apikey:publicApiKey}'));
  assert.ok(moduleSource.includes('result?.video_url'));
  assert.ok(moduleSource.includes("hero.src=heroUrl"));
  assert.match(moduleSource, /loadPublicHeroVideo=async/);
  assert.doesNotMatch(moduleSource, /alpha_video_status&job_id=37c29f56-463e-4ec9-a6b4-731693b0a698/);
  assert.doesNotMatch(moduleSource, /heroJob=completed\.find|item\.id==="37c29f56-463e-4ec9-a6b4-731693b0a698"/);
});

test("dashboard tool cards use vivid balanced gold-blue glass; video preview frames are removed without changing scrolling", async () => {
  const theme = await readFile(new URL("../styles/lokal-luxe-theme.css", import.meta.url), "utf8");
  assert.match(styles, /min-height:240px/);
  assert.match(styles, /border:0!important;border-radius:0!important;background:transparent!important/);
  assert.match(styles, /overflow-x:auto;overflow-y:hidden/);
  assert.match(styles, /lokal-video-tile--portrait/);
  assert.match(theme, /rgba\(255,163,111,.64\)/);
  assert.match(theme, /rgba\(77,184,216,.44\)/);
  assert.match(theme, /stroke:#ffc08f!important/);
  assert.match(theme, /stroke:#8ce9f4!important/);
  assert.match(theme, /#workspace-app #page-home \.app-tool/);
});

test("video wall keeps the charcoal and copper theme and supports mobile", () => {
  assert.match(styles, /#090d11/);
  assert.match(styles, /#ff9a74/);
  assert.match(styles, /@media\(max-width:760px\)/);
  assert.match(styles, /backdrop-filter:blur/);
});

test("WAN 2.2 stays on Alpha and Zharf I2V/T2V open their own studios", () => {
  assert.match(html, /data-page="video" data-video-tool="wan22"/);
  assert.match(html, /data-page="image-to-video" data-video-tool="i2v"/);
  assert.match(html, /data-page="text-to-video" data-video-tool="t2v"/);
  assert.match(html, /lokal:open-zharf-video-studio/);
  assert.match(html, /initVideoStudio\(\{\s*supabase,\s*callArmexApi,\s*loadWalletBalance\s*\}\)/);
  assert.match(html, /هزینه بر اساس تعرفهٔ زندهٔ ژرف محاسبه می‌شود/);
});

test("Zharf studios use live prices and authenticated wallet-backed generation", () => {
  assert.match(zharfModuleSource, /\/api\/video-pricing/);
  assert.match(zharfModuleSource, /prices_valid_until/);
  assert.match(zharfModuleSource, /price_toman/);
  assert.match(zharfModuleSource, /create_zharf_video/);
  assert.match(zharfModuleSource, /zharf_video_status/);
  assert.match(zharfModuleSource, /create_media_upload/);
  assert.match(zharfModuleSource, /video-image-upload/);
  assert.match(html, /id="zharf-i2v-generate"/);
  assert.match(html, /id="zharf-t2v-generate"/);
  assert.match(html, /initZharfVideoStudios\(\{ supabase, callArmexApi, loadWalletBalance \}\)/);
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

test("Zharf I2V can be submitted when the provider omits optional aspect ratio or resolution metadata", () => {
  assert.match(zharfModuleSource, /button\.disabled = !model \|\| !model\.durations\?\.length/);
  assert.match(zharfModuleSource, /supportedRatios\.length && !supportedRatios\.includes\(ratio\)/);
  assert.match(zharfModuleSource, /supportedResolutions\.length && !supportedResolutions\.includes\(resolution\)/);
  assert.match(zharfModuleSource, /\.\.\.\(ratio \? \{ aspect_ratio:ratio \} : \{\}\)/);
  assert.match(zharfModuleSource, /کاتالوگ ژرف دریافت شد؛ مشخصات مدل آمادهٔ انتخاب است/);
});

test("workspace route iterates all pages with the NodeList selector and restores selected visibility", () => {
  assert.match(html, /const pageElement=document\.getElementById\('page-'\+target\)/);
  assert.match(html, /document\.querySelectorAll\('\.page'\)\.forEach/);
  assert.doesNotMatch(html, /document\.querySelector\('\.page'\)\.forEach/);
  assert.doesNotMatch(html, /\$\('\.page'\)\.forEach/);
  assert.match(html, /p\.hidden=!selected/);
  assert.match(html, /if\(pageElement\)pageElement\.hidden=false/);
});

test("video studio pages are siblings of the home dashboard, not nested inside it", () => {
  const homeStart = html.indexOf('<section class="page active" id="page-home">');
  const v2vStart = html.indexOf('<section class="page" id="page-video-to-video"');
  assert.ok(homeStart >= 0 && v2vStart > homeStart);
  const homeFragment = html.slice(homeStart, v2vStart).trimEnd();
  assert.ok(homeFragment.endsWith('</div></div></section>'), "the home dashboard must close before the V2V page starts");
  for (const id of ["page-video-to-video", "page-image-to-video", "page-text-to-video", "page-prompt", "page-chat", "page-image"]) {
    const pageStart = html.indexOf('id="' + id + '"');
    assert.ok(pageStart > v2vStart || id === "page-image", id + " must be outside the home dashboard");
  }
});

test("protected dashboard tools focus the login panel when no authenticated session exists", () => {
  assert.match(html, /window\.addEventListener\('lokal:require-auth',event=>/);
  assert.match(html, /authSection\?\.scrollIntoView\(\{behavior:'auto',block:'center'\}\)/);
  assert.match(html, /authForm\.hidden=Boolean\(activeSession\?\.user\)/);
  assert.match(html, /toolLabels\[requestedTool\]/);
});

test("public feature cards and dashboard video tools retain distinct destinations", () => {
  assert.match(html, /class="feature" data-page="chat"/);
  assert.match(html, /class="feature" data-page="image"/);
  assert.match(html, /class="feature" data-page="prompt"/);
  assert.match(html, /data-page="video" data-video-tool="wan22"/);
  assert.match(html, /data-page="image-to-video" data-video-tool="i2v"/);
  assert.match(html, /data-page="video-to-video" data-video-tool="v2v"/);
  assert.match(html, /data-page="text-to-video" data-video-tool="t2v"/);
  assert.match(html, /const target=card\.dataset\.page\|\|card\.dataset\.go/);
  assert.match(html, /const page=card\.dataset\.page/);
});
