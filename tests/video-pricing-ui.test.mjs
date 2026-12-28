import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, ui, endpoint, catalogModule] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/video/video-pricing.js", "utf8"),
  readFile("functions/api/video-pricing.js", "utf8"),
  readFile("supabase/functions/_shared/zharf-video-catalog.js", "utf8"),
]);

test("all four video tariffs share one consecutive pricing grid", () => {
  const sectionStart = html.indexOf('id="pricing"');
  const sectionEnd = html.indexOf("</section>", sectionStart);
  const section = html.slice(sectionStart, sectionEnd);
  assert.match(section, /تعرفهٔ شفاف ساخت ویدئو/);
  assert.match(section, /class="pricing-grid pricing-grid-four"/);
  assert.match(section, /WAN 2\.2/);
  assert.match(section, /۱۰٬۰۰۰ تومان/);
  assert.match(section, /تصویر به ویدئو · I2V/);
  assert.match(section, /متن به ویدئو · T2V/);
  assert.match(section, /ویرایش ویدئو · V2V/);
  assert.doesNotMatch(section, /ماهانه|اشتراک|پایه|حرفه‌ای|ویژه/);
  for (const type of ["i2v", "t2v", "v2v"]) {
    assert.match(section, new RegExp('data-video-tariff="' + type + '"'));
  }
  assert.match(section, /VIDEO EDIT/);
  assert.match(ui, /رزولوشن‌های پشتیبانی‌شده/);
  assert.doesNotMatch(html, /id="v2v-pricing"/);
  assert.doesNotMatch(section, /ZHARF AI|ALPHA AI|ژرف|آلفا/);
  assert.doesNotMatch(html, /تعرفهٔ مستقل ویدئو به ویدئو/);
});

test("pricing, landing, sign-in and tool icons use the approved V2V spectrum while ordinary panels stay neutral", async () => {
  const theme = await readFile("styles/lokal-luxe-theme.css", "utf8");
  const goldGlow = "rgba(255,163,111,.20)";
  const blueGlow = "rgba(77,184,216,.11)";
  const baseGlass = "linear-gradient(145deg,rgba(67,52,44,.52),rgba(24,29,35,.44) 55%,rgba(10,15,22,.58))";
  assert.ok(theme.includes(goldGlow));
  assert.ok(theme.includes(blueGlow));
  assert.ok(theme.includes(baseGlass));
  const iconOnlyStart = theme.lastIndexOf("/* Scoped approved V2V spectrum:");
  const nextThemeBlock = theme.indexOf("\n\n/*", iconOnlyStart + 1);
  const iconOnlyBlock = theme.slice(iconOnlyStart, nextThemeBlock === -1 ? theme.length : nextThemeBlock);
  assert.match(iconOnlyBlock, /#public-site \.feature-icon/);
  assert.match(iconOnlyBlock, /#workspace-app \.app-tool \.feature-icon/);
  assert.doesNotMatch(iconOnlyBlock, /#workspace-app \.panel|#workspace-app \.app-tool,|#public-site \.pricing-grid-four \.pricing-card/);
  assert.doesNotMatch(theme, /Glass v2 — stronger visible glass tint/);
  assert.doesNotMatch(theme, /--lokal-gold|--lokal-blue|#d9ad84|#e8c9a6|#75bfd9/);
  assert.match(html, /\.pricing-card\.pricing-featured/);
  assert.match(html, /\.pricing-card:before/);
  assert.match(theme, /pricing-grid-four/);
});

test("V2V is an authorized workspace destination and opens its dedicated studio", () => {
  assert.match(html, /workspacePages=new Set\(\[[^\]]*[\'"]video-to-video[\'"]/);
  assert.match(html, /data-page="video-to-video" data-video-tool="v2v"/);
  assert.match(html, /id="page-video-to-video" data-zharf-studio="v2v"/);
  assert.match(html, /lokal:open-zharf-v2v-studio/);
});

test("homepage loads and refreshes the live tariff renderer", () => {
  assert.match(html, /modules\/video\/video-pricing\.js/);
  assert.match(html, /refresh-video-tariffs/);
  assert.match(ui, /fetch\("\/api\/video-pricing"/);
  assert.match(ui, /prices_valid_until/);
  assert.match(ui, /price_toman/);
  assert.match(ui, /تعرفهٔ زنده/);
  assert.match(ui, /قیمت حدسی نمایش داده نمی‌شود/);
  assert.match(ui, /renderV2VModel/);
  assert.match(ui, /resolution_rates/);
  assert.match(ui, /appendResolutionRates/);
  assert.match(ui, /document\.createElement\("details"\)/);
  assert.match(ui, /document\.createElement\("summary"\)/);
  assert.match(ui, /minimumPrice\(prices\)/);
  assert.match(ui, /appendRateDisclosure/);
  assert.match(ui, /rate\.resolution/);
  assert.match(ui, /از /);
  assert.match(ui, /مشاهدهٔ تعرفهٔ کامل/);
  assert.match(ui, /appendRateDisclosure\(section,/);
  assert.match(ui, /validUntil\.getTime\(\) <= Date\.now\(\)/);
  assert.match(ui, /قیمت معتبر در دسترس نیست/);
  assert.match(catalogModule, /source_duration_min_seconds/);
  assert.match(ui, /data-video-tariff/);
});

test("public tariff endpoint delegates to the canonical catalog and exposes only final prices", () => {
  assert.match(endpoint, /fetchZharfVideoCatalog/);
  assert.match(endpoint, /buildPublicVideoCatalog/);
  assert.match(catalogModule, /https:\/\/platform\.zharf\.ai\/v1\/models/);
  assert.match(catalogModule, /include_unavailable=true/);
  assert.match(catalogModule, /VIDEO_MARKUP_TOMAN = 10_000/);
  assert.match(catalogModule, /price_toman: providerCost \+ VIDEO_MARKUP_TOMAN/);
  assert.match(catalogModule, /prices_by_duration/);
  assert.match(catalogModule, /resolution_rates/);
  assert.match(catalogModule, /prices_valid_until/);
  assert.match(endpoint, /Cache-Control.*no-store/);
  assert.doesNotMatch(endpoint, /Authorization|ZHARF_API_KEY|video\/generations/);
});

test("only the selected additional live Zharf models are added to existing video selectors", () => {
  for (const id of ["seedance-2-5-flash-text-to-video-basic", "kling-v4-flash-text-to-video", "minimax-h3-hyper-text-to-video", "minimax-h3-hyper-image-to-video", "wan-2-7-pro-image-to-video"]) {
    assert.ok(catalogModule.includes(`"${id}"`), `missing shared model ${id}`);
  }
  assert.match(catalogModule, /VIDEO_MARKUP_TOMAN = 10_000/);
  assert.match(catalogModule, /price_toman: providerCost \+ VIDEO_MARKUP_TOMAN/);
});

test("only catalog-supported model duration prices are displayed", () => {
  assert.match(catalogModule, /media_price_by_duration/);
  assert.match(catalogModule, /durationBoundsForModel/);
  assert.match(catalogModule, /filter\(Boolean\)/);
  assert.match(ui, /model\.durations/);
});


test("Zharf tariff and reservation paths round decimal provider costs to the same whole toman", async () => {
  const backend = await readFile("supabase/functions/armex-api/zharf-video-api.ts", "utf8");
  const studio = await readFile("modules/video/zharf-v2v-studio.js", "utf8");
  assert.match(catalogModule, /ceilDecimalProduct/);
  assert.match(catalogModule, /price_toman: providerCost \+ VIDEO_MARKUP_TOMAN/);
  assert.match(catalogModule, /prices_by_duration/);
  assert.doesNotMatch(endpoint, /provider_cost_toman:|markup_toman:/);
  assert.match(backend, /ceilDecimalProduct/);
  assert.match(backend, /providerCost = price/);
  assert.match(backend, /price_toman: providerCost \+ MARKUP_TOMAN/);
  assert.match(studio, /prices_by_duration\?\.find/);
  assert.match(ui, /appendRateDisclosure/);
  assert.match(ui, /summary\.textContent = minimum == null/);
  assert.match(ui, /appendDurationRows\(rows, prices\)/);
  assert.doesNotMatch(ui, /prices\[0\]\.price_toman|prices\[prices\.length - 1\]\.price_toman/);
  assert.doesNotMatch(ui, /provider_cost_toman|provider_cost_per_second_toman|کارمزد ثابت/);
  assert.doesNotMatch(studio, /provider_cost_toman|provider_cost_per_second_toman|هزینهٔ ژرف|سهم LOKAL/);
  assert.doesNotMatch(ui, /Math\.ceil\(perSecond \*/);
  assert.doesNotMatch(studio, /Math\.ceil\(rate\.provider_cost_per_second_toman/);
});

test("video tariff renderer parses decimal provider rates with single-escaped digit tokens", () => {
  assert.ok(ui.includes("match(/^([+]?)(\\d+)"), "digit matcher must use a single regex escape");
  assert.equal(ui.includes("match(/^([+]?)(\\\\d+)"), false, "double-escaped digit matcher is invalid");
});

test("Zharf user-facing tariff amounts never render fractional toman", async () => {
  const studio = await readFile("modules/video/zharf-video-studios.js", "utf8");
  assert.match(studio, /maximumFractionDigits: 0/);
  assert.match(catalogModule, /ceilDecimalProduct\(rawRate, duration \* 1000\)/);
  assert.match(catalogModule, /ceilDecimalProduct\(raw, 1000\)/);
  assert.match(ui, /maximumFractionDigits: 0/);
  assert.match(studio, /maximumFractionDigits: 0/);
});


test("Wan 3.0 T2V appears alongside LongCat with live duration and per-resolution prices", async () => {
  const studio = await readFile("modules/video/zharf-video-studios.js", "utf8");
  const backend = await readFile("supabase/functions/armex-api/zharf-video-api.ts", "utf8");
  assert.match(catalogModule, /"wan-3-0-text-to-video"/);
  assert.match(catalogModule, /durationBoundsForModel/);
  assert.match(catalogModule, /providerCostForModel\(id, pricing, duration, resolution\)/);
  assert.match(catalogModule, /prices_by_duration/);
  assert.match(catalogModule, /"wan-3-0-text-to-video": \{ min: 2, max: 30 \}/);
  assert.match(backend, /findAvailableVideoModel/);
  assert.match(studio, /const quoteFor = \(model, duration, resolution\)/);
  assert.match(studio, /resolution_rates/);
  assert.match(studio, /config\.resolution\)\?\.addEventListener\("change"/);
  assert.match(html, /id="zharf-t2v-model"/);
  assert.match(catalogModule, /"longcat-distilled-text-to-video"/);
});
