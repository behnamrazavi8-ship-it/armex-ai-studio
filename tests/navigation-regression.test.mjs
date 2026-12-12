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

test("public tool entry opens the selected workspace page without an intermediate dashboard history entry", () => {
  const handler = html.slice(html.indexOf("const openTool=()=>"), html.indexOf("card.addEventListener('click',openTool)"));
  assert.match(handler, /history\.pushState\(\{lokalRoute:'workspace',lokalWorkspacePage:page\}/);
  assert.doesNotMatch(handler, /lokalWorkspacePage:'home',lokalWorkspaceRoot:true/);
  assert.match(html, /event\.state\?\.lokalRoute==='public'/);
  assert.match(html, /event\.state\?\.lokalRoute==='workspace'/);
});

test("guest tool cards request authentication without opening the workspace", () => {
  const handler = html.slice(html.indexOf("const openTool=()=>"), html.indexOf("card.addEventListener('click',openTool)"));
  assert.match(handler, /workspace\.dataset\.authenticated!=='true'/);
  assert.match(handler, /lokal:require-auth/);
  assert.doesNotMatch(handler, /lokal:show-workspace/);
  assert.match(html, /\$\$\('\[data-page\]:not\(\.feature\)'\)/);
});

test("Back from a public-site tool returns directly to the public tools page", () => {
  const handler = html.slice(html.indexOf("const openTool=()=>"), html.indexOf("card.addEventListener('click',openTool)"));
  assert.match(handler, /history\.pushState\(\{lokalRoute:'workspace',lokalWorkspacePage:page\}/);
  assert.doesNotMatch(handler, /history\.pushState\(\{lokalRoute:'workspace',lokalWorkspacePage:'home'/);
  assert.match(html, /if\(event\.state\?\.lokalRoute==='public'\)/);
});
