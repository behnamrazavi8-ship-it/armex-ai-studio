import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, ui, endpoint] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("modules/video/video-pricing.js", "utf8"),
  readFile("functions/api/video-pricing.js", "utf8"),
]);

test("homepage pricing section is video tariffs, not proposed monthly memberships", () => {
  const section = html.slice(html.indexOf('id="pricing"'), html.indexOf("</section>", html.indexOf('id="pricing"')));
  assert.match(section, /تعرفهٔ شفاف ساخت ویدئو/);
  assert.match(section, /WAN 2\.2/);
  assert.match(section, /۱۰٬۰۰۰ تومان/);
  assert.match(section, /تصویر به ویدئو · I2V/);
  assert.match(section, /متن به ویدئو · T2V/);
  assert.doesNotMatch(section, /ماهانه|اشتراک|پایه|حرفه‌ای|ویژه/);
  assert.match(section, /data-video-tariff="i2v"/);
  assert.match(section, /data-video-tariff="t2v"/);
});

test("homepage loads and refreshes the live tariff renderer", () => {
  assert.match(html, /modules\/video\/video-pricing\.js/);
  assert.match(html, /refresh-video-tariffs/);
  assert.match(ui, /fetch\("\/api\/video-pricing"/);
  assert.match(ui, /prices_valid_until/);
  assert.match(ui, /price_toman/);
  assert.match(ui, /تعرفهٔ زنده/);
  assert.match(ui, /قیمت حدسی نمایش داده نمی‌شود/);
});

test("public tariff endpoint reads the Zharf catalog and applies exact 10,000 toman markup", () => {
  assert.match(endpoint, /https:\/\/platform\.zharf\.ai\/v1\/models/);
  assert.match(endpoint, /MARKUP_TOMAN = 10000/);
  assert.match(endpoint, /provider_cost_toman: providerCost/);
  assert.match(endpoint, /price_toman: providerCost \+ MARKUP_TOMAN/);
  assert.match(endpoint, /prices_valid_until/);
  assert.match(endpoint, /Cache-Control.*no-store/);
  assert.doesNotMatch(endpoint, /Authorization|ZHARF_API_KEY|video\/generations/);
});

test("only catalog-supported model duration prices are displayed", () => {
  assert.match(endpoint, /media_price_by_duration/);
  assert.match(endpoint, /durationOptions/);
  assert.match(endpoint, /filter\(Boolean\)/);
  assert.match(ui, /model\.durations/);
});
