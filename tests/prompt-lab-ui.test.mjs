import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
test("Prompt Factory is a dedicated workspace enhancement on the existing Prompt Lab route", async () => {
 const html = await read("index.html");
 const module = await read("modules/prompt-lab/prompt-lab.js");
 const css = await read("modules/prompt-lab/prompt-lab.css");
 const headers = await read("_headers");
 assert.match(html, /modules\/prompt-lab\/prompt-lab\.js/);
 assert.match(html, /modules\/prompt-lab\/prompt-lab\.css/);
 assert.match(module, /Semantic IR/);
 assert.match(module, /initPromptLab\(\);/);
 assert.match(module, /lokal:ai-prompt-result/);
 assert.match(module, /factory-send-image/);
 assert.match(html, /promptReferenceImageButton" type="button" disabled/);
 assert.match(html, /promptReferenceImageButton" type="button" disabled/);
 assert.doesNotMatch(html, /requestBody\.image_urls|requestBody\.image_url|requestBody\.image_base64/);
 assert.match(css, /prompt-factory-layout/);
 assert.match(headers, /Cache-Control: no-cache, no-store, must-revalidate/);
});
test("Prompt Factory disables reference-image forwarding while Terra is text-only", async () => {
 const html = await read("index.html");
 assert.match(html, /promptReferenceImageButton" type="button" disabled/);
 assert.match(html, /promptReferenceImageButton" type="button" disabled/);
 assert.doesNotMatch(html, /requestBody\.image_urls|requestBody\.image_url|requestBody\.image_base64/);
});
test("Staging Prompt Intelligence allows the verified preview origin", async () => {
 const source = await read("supabase/staging/functions/prompt-understanding/index.ts");
 assert.match(source, /parsed\.hostname === "preview\.lokal-ai\.net"/);
});
test("Prompt Factory UI does not directly call generation, wallet, or provider endpoints", async () => {
 const module = await read("modules/prompt-lab/prompt-lab.js");
 assert.doesNotMatch(module, /fetch\s*\(/);
 assert.doesNotMatch(module, /generate_image|generate_video|wallet|ALPHA_API_KEY/i);
});

test("Semantic Prompt Intelligence prioritizes explicit scene constraints over subject stereotypes", async () => {
 const source = await read("supabase/staging/functions/prompt-understanding/index.ts");
 assert.match(source, /snowman explicitly requested in summer/);
 assert.match(source, /Do not infer a season, weather, location, or background from the subject alone/);
});

test("Prompt Lab routes to the dedicated Zharf Terra endpoint for the current environment", async () => {
 const html = await read("index.html");
 const config = await read("lokal-config.js");
 assert.match(html, /config\.supabaseUrl/);
 assert.match(html, /config\.supabaseAnonKey/);
 assert.match(config, /supabaseUrl:\s*"https:\/\/znendbwkmcldttugvwnr\.supabase\.co"/);
 assert.match(config, /productionPromptWorkshopHost = \["lokal-ai\.net", "www\.lokal-ai\.net"\]/);
 assert.match(config, /promptWorkshopSupabaseUrl: productionPromptWorkshopHost \? "https:\/\/znendbwkmcldttugvwnr\.supabase\.co" : "https:\/\/pismnyrbbdrreugpxjcj\.supabase\.co"/);
 assert.match(html, /const selectedModel="zharf-terra"/);
 assert.match(html, /promptWorkshopSupabaseUrl[\s\S]*?slug:"prompt-understanding-terra"/);
 const activePrompt = html.slice(html.indexOf('window.addEventListener("lokal:generate-ai-prompt"')).replace(/\/\*[\s\S]*?\*\//g, "");
 assert.match(activePrompt, /slug:"prompt-understanding-terra"/);
 assert.doesNotMatch(activePrompt, /prompt-understanding-glm|slug:"prompt-understanding"/);
 assert.doesNotMatch(html, /promptIntelligenceUrl|promptIntelligenceAnonKey/);
});

test("Zharf Terra is the only Prompt Lab model and remains isolated to Prompt Factory", async () => {
 const html = await read("index.html");
 const promptPage = html.match(/<section class="page" id="page-prompt">([\s\S]*?)<\/section>/)?.[1] || "";
 const imagePage = html.match(/<section class="page" id="page-image">([\s\S]*?)<\/section>/)?.[1] || "";
 assert.match(promptPage, /id="promptModel"/);
 assert.match(promptPage, /<option value="zharf-terra" selected>GPT-6\.1 Terra/);
 assert.doesNotMatch(promptPage, /cloudflare-glm|openrouter|GPT-4o-mini|GLM-4\.7/);
 assert.match(promptPage, /مدل تحلیل هوشمند/);
 assert.doesNotMatch(promptPage, /آزمایشی/);
 assert.doesNotMatch(imagePage, /promptModel|cloudflare-glm/);
});


test("Prompt Factory hides dashboard entry controls while the prompt editor is active", async () => {
 const html = await read("index.html");
 const css = await read("modules/prompt-lab/prompt-lab.css");
 assert.match(html, /lokal-prompt-active',target==='prompt'/);
 assert.match(css, /lokal-prompt-active #workspace-app \.sidebar \[data-page="home"\]/);
 assert.match(css, /lokal-prompt-active \.mobile-nav \[data-open-workspace\]/);
 const promptModule = await read("modules/prompt-lab/prompt-lab.js");
 assert.match(promptModule, /factory-send-image/);
 assert.match(promptModule, /lokalShowPage\?\.\("image"\)/);
});

test("successful login and restored sessions stay on the public homepage until a tool is selected", async () => {
 const html = await read("index.html");
 assert.match(html, /let landingView=true;let activeSession=null;let routeInitialized=false;/);
 assert.match(html, /if\(user&&!routeInitialized\)\{[\s\S]*?landingView=true;routeInitialized=true;/);
 assert.doesNotMatch(html, /if\(session\)\{window\.lokalShowPage\?\.\("home"\)/);
 assert.doesNotMatch(html, /if\(next&&\(event==="SIGNED_IN"\|\|event==="INITIAL_SESSION"\)\)\{window\.lokalShowPage\?\.\("home"\)/);
});


test("Android hardware Back follows app routes and exits from public home without signing out", async () => {
 const html = await read("index.html");
 const handler = html.match(/window\.addEventListener\('popstate',event=>\{([\s\S]*?)\n \}\);/)?.[1] || "";
 assert.match(handler, /event\.state\?\.lokalRoute==='public'[\s\S]*?lokal:show-public-home/);
 assert.match(handler, /event\.state\?\.lokalRoute==='workspace'[\s\S]*?lokal:show-workspace/);
 assert.match(handler, /if\(workspaceRoot&&!workspaceRoot\.hidden\)[\s\S]*?lokal:show-public-home/);
 assert.doesNotMatch(handler, /history\.pushState|lokalBackGuard|signOut/);
 assert.match(html, /lokalShowPage\?\.\(event\.detail\?\.page\|\|'home',\{history:event\.detail\?\.history!==false\}\)/);
 assert.match(html, /detail:\{page,history:false\}/);
 assert.match(html, /#public-site a\[href\^="#"\]/);
 assert.match(html, /event\.preventDefault\(\);[\s\S]*?target\.scrollIntoView/);
 assert.match(html, /document\.getElementById\("auth-signout"\)\.addEventListener\("click",async\(\)=>\{const \{error\}=await supabase\.auth\.signOut\(\)/);
});

test("Prompt Lab prefers the model-generated final prompt while retaining the validated Semantic IR", async () => {
 const html = await read("index.html");
 assert.match(html, /result\.generation_prompt==="string"[\s\S]*?renderPromptFromIR\(result\.ir/);
});


test("Prompt Lab transfers the selected aspect ratio into Image Studio and refreshes its quote", async () => {
 const module = await read("modules/prompt-lab/prompt-lab.js");
 assert.match(module, /document\.getElementById\("ratio"\)\?\.value/);
 assert.match(module, /document\.getElementById\("imageAspectRatio"\)/);
 assert.match(module, /imageRatio\.value=selectedRatio/);
 assert.match(module, /imageRatio\.dispatchEvent\(new Event\("change",\{bubbles:true\}\)\)/);
});


test("Unknown synchronous Zharf image submissions stop the fake progress loop without clearing the reservation key", async () => {
 const html = await read("index.html");
 const unknownBranch = html.match(/if\(status==="submission_unknown"\)\{([\s\S]*?)\n    \}/)?.[1] || "";
 assert.match(unknownBranch, /hideImageProgress\(\)/);
 assert.match(unknownBranch, /مبلغ رزروشده حفظ می‌شود/);
 assert.match(unknownBranch, /return null/);
 assert.doesNotMatch(unknownBranch, /removeItem\(pendingImageJobKey/);
});

 
test("Prompt Builder distinguishes reference-video editing from image and text-to-video creation", async () => {
 const html = await read("index.html");
 assert.match(html, /option value="video_edit">ویرایش ویدئوی مرجع/);
 assert.match(html, /if\(type===.video_edit.\)/);
 assert.match(html, /operationType:type===['"]video_edit['"]\?['"]reference_video_edit['"]:['"]create['"]/);
 assert.match(html, /mediaType:type===['"]video_edit['"]\?['"]video['"]:type/);
 const handler = html.slice(html.indexOf("window.addEventListener(\"lokal:generate-ai-prompt\""));
 assert.match(handler, /operation_type:operationType/);
 assert.match(handler, /idea,mediaType,operationType/);
});

 
test("Simple Prompt Builder does not inject generic negative constraints and applies only explicit V2V style or ratio choices", async () => {
 const html = await read("index.html");
 const builder = html.slice(html.indexOf("function buildPrompt()"), html.indexOf("let currentPromptRecord"));
 assert.doesNotMatch(builder, /Avoid visual clutter|distorted anatomy|watermarks|unwanted logos|نوشته‌های تصادفی|واترمارک/);
 assert.match(html, /promptStyleExplicit=false,promptRatioExplicit=false/);
 assert.match(builder, /promptStyleExplicit\?/);
 assert.match(builder, /promptRatioExplicit\?/);
});

test("Prompt Factory can initialize on route entry and exposes a visible base-builder fallback on failure", async () => {
 const module = await read("modules/prompt-lab/prompt-lab.js");
 const html = await read("index.html");
 assert.match(module, /window\.lokalInitPromptLab=initPromptLab/);
 assert.match(module, /lokal:open-prompt/);
 assert.match(module, /data-prompt-factory-init-error/);
 assert.match(module, /existingLayout\?\.contains\(builder\)/);
 assert.match(html, /if\(target==='prompt'\)window\.lokalInitPromptLab\?\.\(\)/);
 assert.match(html, /prompt-lab\.js\?v=5/);
 assert.match(html, /prompt-lab\.css\?v=5/);
});


test("Prompt Factory keeps the base builder visible when enhancement initialization fails or route restoration is delayed", async () => {
 const module = await read("modules/prompt-lab/prompt-lab.js");
 const css = await read("modules/prompt-lab/prompt-lab.css");
 assert.match(module, /builder\.hidden=false/);
 assert.match(module, /builder\.style\.setProperty\("display","block","important"\)/);
 assert.match(module, /page\.removeAttribute\("aria-busy"\)/);
 assert.match(module, /lokal:show-workspace/);
 assert.match(css, /#page-prompt\.active\{display:block!important/);
 assert.match(css, /#page-prompt\.active #prompt-builder\{display:block!important/);
});


test("Prompt Factory transfers its generated prompt to all three Zharf video studios without starting generation", async () => {
 const module = await read("modules/prompt-lab/prompt-lab.js");
 const html = await read("index.html");
 for (const [id, page, target] of [["factory-send-t2v", "text-to-video", "#zharf-t2v-prompt"], ["factory-send-i2v", "image-to-video", "#zharf-i2v-prompt"], ["factory-send-v2v", "video-to-video", "#zharf-v2v-prompt"]]) {
  assert.ok(module.includes(id));
  assert.ok(module.includes('sendToVideoStudio("' + page + '","' + target + '"'));
 }
 assert.ok(module.includes('target.dispatchEvent(new Event("input",{bubbles:true}))'));
 assert.match(module, /پیش از تولید، تصویر مرجع را انتخاب کن/);
 assert.match(module, /پیش از ویرایش، ویدئوی مرجع را بارگذاری کن/);
 assert.doesNotMatch(module, /zharf-t2v-generate|zharf-i2v-generate|zharf-v2v-generate/);
 assert.ok(html.includes("prompt-lab.js?v=6"));
 assert.ok(html.includes("prompt-lab.css?v=6"));
});
