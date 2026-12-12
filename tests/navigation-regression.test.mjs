import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile("index.html", "utf8");
const theme = await readFile("styles/lokal-luxe-theme.css", "utf8");

test("workspace top navigation and hamburger menu are available on desktop and mobile", () => {
  assert.match(html, /id="workspace-home"/);
  assert.match(html, /id="return-workspace"/);
  assert.match(html, /class="menu-toggle"/);
  assert.match(theme, /\.menu-toggle\s*\{[\s\S]*?display:grid/);
  assert.match(theme, /\.account-menu\s*\{[\s\S]*?display:block/);
  assert.match(theme, /@media\(min-width:681px\)\{\.mobile-nav\{display:none!important\}\}/);
  assert.doesNotMatch(theme, /@media\(min-width:681px\)\{\.mobile-nav,\.menu-toggle,\.account-menu\{display:none!important\}\}/);
  assert.match(theme, /#workspace-home\{display:inline-flex!important\}/);
});

test("tool entry records dashboard between the public home and selected tool", () => {
  const home = html.indexOf("lokalWorkspacePage:'home',lokalWorkspaceRoot:true");
  const tool = html.indexOf("lokalWorkspacePage:page},'',location.pathname+location.search+'#workspace-'+page");
  assert.ok(home >= 0 && tool > home);
  assert.match(html, /event\.state\?\.lokalRoute==='workspace'/);
  assert.match(html, /lokalWorkspacePage\|\|'home'/);
});

test("guest tool cards request authentication without opening the workspace", () => {
  const handler = html.slice(html.indexOf("const openTool=()=>"), html.indexOf("card.addEventListener('click',openTool)"));
  assert.match(handler, /workspace\.dataset\.authenticated!=='true'/);
  assert.match(handler, /lokal:require-auth/);
  assert.doesNotMatch(handler, /lokal:show-workspace/);
  assert.match(html, /\$\$\('\[data-page\]:not\(\.feature\)'\)/);
});

test("mobile Back can unwind tool -> dashboard -> public home", () => {
  assert.match(html, /history\.pushState\(\{lokalRoute:'workspace',lokalWorkspacePage:'home',lokalWorkspaceRoot:true\}/);
  assert.match(html, /history\.pushState\(\{lokalRoute:'workspace',lokalWorkspacePage:page\}/);
  assert.match(html, /if\(event\.state\?\.lokalRoute==='public'\)/);
  assert.match(html, /if\(event\.state\?\.lokalRoute==='workspace'\)/);
});
