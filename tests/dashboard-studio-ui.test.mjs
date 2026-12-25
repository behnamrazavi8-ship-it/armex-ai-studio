import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

const [html, moduleSource, styles, videoModuleSource, zharfModuleSource, publicVideoProxy] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.js", "utf8"),
  readFile("modules/dashboard-studio/dashboard-studio.css", "utf8"),
  readFile("modules/video/video-studio.js", "utf8"),
  readFile("modules/video/zharf-video-studios.js", "utf8"),
  readFile("functions/api/armex-api.js", "utf8"),
]);

test("Sound Studio is launched from the public homepage and never appears in the video dashboard", () => {
  const publicFeatures = html.slice(html.indexOf('<section class="section" id="features">'), html.indexOf('<section class="section" id="studios">'));
  const dashboardHome = html.slice(html.indexOf('<section class="page active" id="page-home">'), html.indexOf('<section class="page" id="page-sound-studio">'));
  assert.match(publicFeatures, /class="feature" data-page="sound-studio" role="button" tabindex="0"/);
  assert.match(publicFeatures, /<h3>Sound Studio<\/h3>/);
  assert.match(publicFeatures, /class="feature" data-page="video"[^>]*role="button"/);
  assert.match(html, /document\.querySelectorAll\("\.feature\[data-page\]"\)/);
  assert.match(html, /initSoundStudio/);
  assert.match(html, /id="page-sound-studio"/);
  assert.doesNotMatch(dashboardHome, /Sound Studio|sound-studio|data-page="sound/);
  assert.match(dashboardHome, /<h3>Video Studio · ابزارهای ویدئویی<\/h3>/);
  assert.equal((dashboardHome.match(/class="app-tool video-tool/g) || []).length, 4);
  assert.match(html, /document\.querySelectorAll\("#page-home \.video-tool\[data-page\]"\)/);
  assert.match(dashboardHome, /پروژه‌های ذخیره‌شده/);
  assert.doesNotMatch(dashboardHome, /خروجی‌های صوتی/);
});

test("dashboard loads its visual-only video wall module", () => {
  assert.match(html, /dashboard-studio\.css/);
  assert.match(html, /import\("\.\/modules\/dashboard-studio\/dashboard-studio\.js"\)\.then\(\(\{initDashboardStudio\}\)=>initDashboardStudio\(\)\)\.catch\(error=>/);
  assert.doesNotMatch(html, /import \{ initDashboardStudio \} from/);
  assert.match(moduleSource, /lokal-video-wall/);
});

test("video wall contains only video tiles with no visible copy or Sora showcase", () => {
  assert.match(moduleSource, /lokal-video-grid/);
  assert.match(moduleSource, /const previewSection=provisionalGrid\.closest\("\.lokal-tool-preview"\)/);
  assert.match(moduleSource, /if\(previewSection\)previewSection\.hidden=false/);
  assert.match(moduleSource, /preview\.hidden=grid\.children\.length===0/);
  assert.match(moduleSource, /lokal-video-tile/);
  assert.doesNotMatch(moduleSource, /alpha_video_history|lokal:video-generation-completed/);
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
  assert.ok(moduleSource.includes('video.src=tile.dataset.previewUrl||tile.dataset.videoUrl'));
  assert.match(styles, /lokal-video-tile--landscape/);
  assert.match(styles, /lokal-video-tile--portrait/);
  assert.match(styles, /overflow-x:auto/);
  assert.match(styles, /object-fit:contain/);
});

test("the dashboard renders only the fixed owner-curated video catalog without user history APIs", () => {
  assert.match(moduleSource, /curatedVideoIds/);
  assert.doesNotMatch(moduleSource, /public_lokal_dashboard_video|publicVideoUrl|publicApiKey/);
  assert.ok(moduleSource.includes("/assets/lokal-curated-videos/"));
  assert.doesNotMatch(moduleSource, /alpha_video_history|supabase\.auth\.getSession|lokal:video-generation-completed/);
  assert.match(moduleSource, /video\.muted=true/);
  assert.match(moduleSource, /video\.loop=true/);
  assert.match(moduleSource, /observer\.observe\(tile\)/);
  assert.match(moduleSource, /maxConcurrentVideoLoads=4/);
  assert.match(moduleSource, /pumpVideoLoads/);
  assert.match(moduleSource, /rootMargin:"300px"/);
  assert.match(moduleSource, /syncPreviewPlayback/);
  assert.match(moduleSource, /video\.preload="none"/);
  assert.match(moduleSource, /video\.preload="auto"/);
  assert.match(moduleSource, /entry\.isIntersecting/);
  assert.match(moduleSource, /if\(!tile\?\.isConnected\|\|!visibleTiles\.has\(tile\)\)continue/);
  assert.match(moduleSource, /if\(!pendingTiles\.includes\(tile\)\)pendingTiles\.push\(tile\)/);
  assert.match(moduleSource, /!visibleTiles\.has\(tile\)\)continue/);
  assert.doesNotMatch(moduleSource, /controls autoplay playsinline|openViewer|tile\.addEventListener\("click"/);

});

test("fixed gallery videos are not fetched until visible and concurrency stays mobile-safe", () => {
  assert.match(moduleSource, /const maxConcurrentVideoLoads=4/);
  assert.match(moduleSource, /if\(!tile\?\.isConnected\|\|!visibleTiles\.has\(tile\)\)continue/);
  assert.match(moduleSource, /video\.preload="none"/);
  assert.match(moduleSource, /if\(observer\)observer\.observe\(tile\)/);
  assert.doesNotMatch(moduleSource, /if\(!pendingTiles\.includes\(tile\)\)pendingTiles\.push\(tile\);\s*pumpVideoLoads\(\);\s*\}else/);
  assert.match(moduleSource, /hero\.preload="auto"/);
});

test("dashboard video previews use lightweight static encodes and keep multiple visible tiles moving", () => {
  assert.match(moduleSource, /maxConcurrentPreviewPlayback=4/);
  assert.match(moduleSource, /\.slice\(0,maxConcurrentPreviewPlayback\)/);
  assert.match(moduleSource, /video\.src=tile\.dataset\.previewUrl\|\|tile\.dataset\.videoUrl/);
  assert.match(moduleSource, /staticPreviewUrl=id=>"\/assets\/lokal-curated-videos\/previews\//);
  assert.match(moduleSource, /preview_url:staticPreviewUrl\(id\)/);
  assert.match(moduleSource, /tile=document\.createElement\("div"\)/);
  assert.match(moduleSource, /tile\.setAttribute\("aria-hidden","true"\)/);
  assert.doesNotMatch(moduleSource, /openViewer|tile\.addEventListener\("click"|lokal-video-viewer/);
  assert.match(moduleSource, /pendingTiles\.sort\(\(a,b\)=>\(visibleTiles\.get\(b\)\|\|0\)-\(visibleTiles\.get\(a\)\|\|0\)\)/);
});

test("dashboard ships compact preview assets for every fixed video", async () => {
  const catalog = moduleSource.match(/const curatedVideoIds=\[(.*?)\];/s);
  assert.ok(catalog, "Curated dashboard video catalog must exist");
  const ids = [...catalog[1].matchAll(/"([0-9a-f-]{36})"/g)].map((match) => match[1]);
  assert.equal(ids.length, 12, "All twelve curated dashboard videos must be listed");
  assert.match(moduleSource, /preview_url:staticPreviewUrl\(id\)/);
  for (const id of ids) {
    const original = await stat(new URL(`../assets/lokal-curated-videos/${id}.mp4`, import.meta.url));
    const preview = await stat(new URL(`../assets/lokal-curated-videos/previews/${id}.mp4`, import.meta.url));
    assert.ok(preview.size > 0, `Preview asset is empty: ${id}`);
    assert.ok(preview.size < original.size, `Preview is not smaller than its source: ${id}`);
  }
});
test("core authentication and navigation initialize before optional feature modules", () => {
  assert.doesNotMatch(html, /await import\(/);
  assert.ok(html.indexOf("supabase.auth.onAuthStateChange") < html.indexOf("const initializeOptionalModules"));
  assert.match(html, /Promise\.allSettled\(\[/);
  assert.match(html, /void initializeOptionalModules\(\)/);
});

test("the dashboard keeps its static artwork and never reuses a history video as its hero", () => {
  assert.match(html, /class="art-city-photo dashboard-robot-fallback"/);
  assert.doesNotMatch(html, /dashboard-robot-video/);
  assert.doesNotMatch(moduleSource, /dashboard-robot-video|heroVideoAssigned/);
});

test("the fixed dashboard catalog loads independently of authentication and history refresh", () => {
  assert.match(moduleSource, /try\{loadVideos\(\)\}catch/);
  assert.doesNotMatch(moduleSource, /onAuthStateChange|alpha_video_history|lastHistoryLoadAt/);
  assert.match(html, /import\("\.\/modules\/dashboard-studio\/dashboard-studio\.js"\)\.then\(\(\{initDashboardStudio\}\)=>initDashboardStudio\(\)\)\.catch\(error=>/);
  assert.doesNotMatch(html, /import \{ initDashboardStudio \} from/);
});

test("all owner-selected videos are rendered on dashboard startup", () => {
  assert.match(moduleSource, /curatedVideoIds\.map/);
  assert.match(moduleSource, /allGrids\.forEach/);
  assert.doesNotMatch(moduleSource, /loadPromise|lastHistoryLoadAt|SIGNED_OUT/);
});

test("video URLs are restricted to HTTPS or same-origin sources", () => {
  assert.match(moduleSource, /url\.protocol==="https:"\|\|url\.origin===location\.origin/);
});

test("public hero is full-bleed and all four dashboard tools retain their own video galleries", () => {
  assert.match(html, /class="hero-desktop-panel" aria-label="ویدیوی سینمایی ربات LOKAL AI"><video class="hero-robot-video" src="\.\/assets\/lokal-curated-videos\/[0-9a-f-]{36}\.mp4" muted autoplay loop playsinline preload="auto"/);
  assert.doesNotMatch(html, /<h2>فضای خلاقیت تو، یک‌جا<\/h2>/);
  assert.ok(html.includes('class="video-tool-unit video-tool-unit--wide"><button class="app-tool video-tool video-tool--wide" data-page="image-to-video" data-video-tool="i2v"'));
  for (const tool of ["wan22", "i2v", "v2v", "t2v"]) assert.ok(html.includes(`data-preview-for="${tool}"`));
  assert.ok(moduleSource.includes('const hero=document.querySelector(".hero-robot-video")'));
  assert.ok(moduleSource.includes('staticVideoUrl(heroId)'));
  assert.ok(moduleSource.includes('const curatedVideoIds='));
  assert.ok(moduleSource.includes('hero.src=staticVideoUrl(heroId)'));
  assert.match(moduleSource, /hero.src=staticVideoUrl\(heroId\)/);
  assert.match(moduleSource, /loadPublicHeroVideo=\(\)=>/);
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
  assert.doesNotMatch(html, /هزینه بر اساس تعرفهٔ زندهٔ ژرف محاسبه می‌شود|مبلغ ابتدا در کیف پول رزرو/);
});

test("Zharf studios use live prices and authenticated wallet-backed generation", () => {
  assert.match(zharfModuleSource, /\/api\/video-pricing/);
  assert.doesNotMatch(zharfModuleSource, /prices_valid_until|اعتبار کاتالوگ تا/);
  assert.match(zharfModuleSource, /price_toman/);
  assert.match(zharfModuleSource, /create_zharf_video/);
  assert.match(zharfModuleSource, /zharf_video_status/);
  assert.match(zharfModuleSource, /create_media_upload/);
  assert.match(zharfModuleSource, /video-image-upload/);
  assert.match(html, /id="zharf-i2v-generate"/);
  assert.match(html, /id="zharf-t2v-generate"/);
  assert.ok(html.includes('initZharfVideoStudios})=>initZharfVideoStudios({supabase,callArmexApi,loadWalletBalance})'));
});

test("Video Studio optimizes images and uploads directly to private signed Storage before finalizing", () => {
  assert.match(videoModuleSource, /uploadToSignedUrl\(reservation\.path, reservation\.token, file/);
  assert.match(videoModuleSource, /contentType: file\.type/);
  assert.match(videoModuleSource, /upsert: false/);
  assert.doesNotMatch(videoModuleSource, /uploadThroughProxy|\/api\/video-image-upload/);
  assert.match(videoModuleSource, /prepareImageForUpload/);
  assert.match(videoModuleSource, /canvas\.toBlob\(resolve, "image\/jpeg", 0\.84\)/);
  assert.match(videoModuleSource, /action: "complete_media_upload"/);
  assert.match(videoModuleSource, /video-image-upload-progress/);
  assert.match(videoModuleSource, /preview\?\.insertAdjacentElement\("afterend", track\)/);
  assert.match(videoModuleSource, /در حال بارگذاری تصویر…/);
  assert.match(videoModuleSource, / · در حال ارسال…/);
  assert.match(videoModuleSource, /در حال ارسال مستقیم تصویر به فضای ذخیره‌سازی امن…/);
});

test("Zharf I2V can be submitted when the provider omits optional aspect ratio or resolution metadata", () => {
  assert.match(zharfModuleSource, /if \(!quote\) \{[\s\S]*?if \(button\) button\.disabled = true;/);
  assert.match(zharfModuleSource, /if \(button && !\[\.\.\.activePolls\].*button\.disabled = false;/);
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
  assert.ok(homeFragment.endsWith('</div></section>'), "the home dashboard must close before the V2V page starts");
  assert.equal((homeFragment.match(/<div\b/g) || []).length, (homeFragment.match(/<\/div>/g) || []).length, "the home dashboard div containers must remain balanced");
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


test("dashboard dropdown video galleries stay removed while the hero background video remains", () => {
  assert.match(moduleSource, /Dashboard dropdown video galleries are intentionally disabled/);
  assert.match(moduleSource, /const hero = document\.querySelector\("\.hero-robot-video"\)/);
  assert.doesNotMatch(moduleSource, /staticVideoUrl|renderVideos|curatedVideoIds|public_lokal_dashboard_video|\/api\/armex-api/);
  assert.match(html, /class="hero-robot-video"/);
});


test("dashboard navigation binds every data-page control without calling forEach on a single element", () => {
  assert.match(html, /document\.querySelectorAll\('\[data-page\]:not\(\.feature\)'\)\.forEach/);
  assert.doesNotMatch(html, /document\.querySelector\('\[data-page\]:not\(\.feature\)'\)\.forEach/);
});

test("dashboard active tool count includes only the four video tools", () => {
  assert.match(html, /id="activeToolCount"/);
  assert.ok(html.includes('activeToolCount.textContent=document.querySelectorAll("#page-home .video-tool[data-page]").length.toLocaleString("fa-IR")'));
  for (const tool of ["wan22", "i2v", "v2v", "t2v"]) assert.match(html, new RegExp('data-video-tool="' + tool + '"'));
  const dashboardHome = html.slice(html.indexOf('<section class="page active" id="page-home">'), html.indexOf('<section class="page" id="page-sound-studio">'));
  assert.doesNotMatch(dashboardHome, /data-page="sound-studio"|Sound Studio/);
  assert.match(html, /class="feature" data-page="sound-studio"/);
});



test("dashboard dropdown showcases stay absent while Studio Video history remains playable", () => {
  assert.doesNotMatch(moduleSource, /tile=document\.createElement|renderVideos|curatedVideoIds/);
  assert.match(moduleSource, /Dashboard dropdown video galleries are intentionally disabled/);
  assert.match(videoModuleSource, /video\.controls = true/);
  assert.match(videoModuleSource, /ویدئوی ساخته‌شده/);
});
