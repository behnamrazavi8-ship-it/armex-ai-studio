import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
test("Prompt Factory is a dedicated workspace enhancement on the existing Prompt Lab route", async () => {
 const html = await read("index.html");
 const module = await read("modules/prompt-lab/prompt-lab.js");
 const css = await read("modules/prompt-lab/prompt-lab.css");
 assert.match(html, /modules\/prompt-lab\/prompt-lab\.js/);
 assert.match(html, /modules\/prompt-lab\/prompt-lab\.css/);
 assert.match(module, /Semantic IR/);
 assert.match(module, /initPromptLab\(\);/);
 assert.match(module, /lokal:ai-prompt-result/);
 assert.match(module, /factory-send-image/);
 assert.match(html, /action=conversation&id=/);
 assert.match(html, /requestBody\.image_urls=freshImageUrls/);
 assert.match(css, /prompt-factory-layout/);
});
test("Prompt Factory forwards private chat image IDs to the authenticated understanding endpoint", async () => {
 const html = await read("index.html");
 assert.match(html, /action=conversation&id=/);
 assert.match(html, /requestBody\.image_urls=freshImageUrls/);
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

test("Prompt Lab keeps GPT on Production and isolates the optional GLM route to Staging", async () => {
 const html = await read("index.html");
 const config = await read("lokal-config.js");
 assert.match(html, /config\.supabaseUrl/);
 assert.match(html, /config\.supabaseAnonKey/);
 assert.match(config, /supabaseUrl:\s*"https:\/\/znendbwkmcldttugvwnr\.supabase\.co"/);
 assert.match(config, /promptWorkshopSupabaseUrl:\s*"https:\/\/pismnyrbbdrreugpxjcj\.supabase\.co"/);
 assert.match(html, /selectedModel==="cloudflare-glm"[\s\S]*?promptWorkshopSupabaseUrl/);
 assert.match(html, /slug:"prompt-understanding"/);
 assert.match(html, /slug:selectedModel==="zharf-terra"\?"prompt-understanding-terra":"prompt-understanding-glm"/);
 assert.doesNotMatch(html, /promptIntelligenceUrl|promptIntelligenceAnonKey/);
});

test("GLM is the default Prompt Lab model and remains isolated to Prompt Factory", async () => {
 const html = await read("index.html");
 const promptPage = html.match(/<section class="page" id="page-prompt">([\s\S]*?)<\/section>/)?.[1] || "";
 const imagePage = html.match(/<section class="page" id="page-image">([\s\S]*?)<\/section>/)?.[1] || "";
 assert.match(promptPage, /id="promptModel"/);
 assert.match(promptPage, /<option value="cloudflare-glm" selected>GLM-4\.7-Flash · پیش‌فرض رایگان · فقط متنی<\/option>/);
 assert.match(promptPage, /value="openrouter">GPT-4o-mini · جایگزین با پشتیبانی تصویر/);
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
