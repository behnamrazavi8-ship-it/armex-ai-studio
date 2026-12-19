import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

const [html, chatApi, chatUi, imageEditor, imageEditApi, promptGlm, promptLegacy, promptStagingLegacy, promptTerra] = await Promise.all([
  read("index.html"),
  read("supabase/functions/armex-api/index.ts"),
  read("modules/chat/chat.js"),
  read("modules/image-editor/image-editor.js"),
  read("supabase/functions/armex-api/image-edit-api.ts"),
  read("supabase/functions/prompt-understanding-glm/index.ts"),
  read("supabase/functions/prompt-understanding/index.ts"),
  read("supabase/staging/functions/prompt-understanding/index.ts"),
  read("supabase/functions/prompt-understanding-terra/index.ts"),
]);

test("Smart Chat exposes only the two Zharf models and rejects all non-Zharf inference", () => {
  const selector = html.match(/<select id="chat-model" aria-label="مدل چت">([\s\S]*?)<\/select>/)?.[1] || "";
  assert.match(selector, /gemma-4-e2b/);
  assert.match(selector, /deepseek-v4\.1-flash-1214/);
  assert.doesNotMatch(selector, /gpt-4o-mini|GPT-4o-mini|openrouter/i);
  assert.match(chatApi, /const allowedModels = \(\): string\[\] => \[DEFAULT_MODEL, ZHARF_CHAT_MODEL\]/);
  assert.match(chatApi, /فقط مدل‌های تجاری ژرف برای چت فعال هستند/);
  assert.doesNotMatch(chatApi, /OPENROUTER_URL|openRouterKey|openai\/gpt-4o-mini/);
  assert.match(chatApi, /ZHARF_URL \+ "\/chat\/completions"/);
});

test("Image generation offers only paid Zharf models; new Cloudflare requests fail closed", () => {
  const selector = html.match(/<select class="input" id="imageModel">([\s\S]*?)<\/select>/)?.[1] || "";
  assert.doesNotMatch(selector, /flux-schnell|FLUX\.1 Schnell/i);
  assert.match(selector, /gpt-image-2/);
  assert.match(html, /مدل‌های تجاری ژرف فعال‌اند؛ تولید تصویر از سهمیه روزانه Cloudflare استفاده نمی‌کند/);
  const generate = chatApi.slice(chatApi.indexOf("const generateImage ="), chatApi.indexOf("const getImageJobStatus ="));
  assert.ok(generate.indexOf("if (existingImageJob)") < generate.indexOf("مدل رایگان Cloudflare برای تولید تصویر غیرفعال شده است"));
});

test("Image editing exposes paid Zharf models only and preserves legacy job recovery", () => {
  assert.doesNotMatch(imageEditor, /value="flux-free"/);
  assert.match(imageEditor, /value="muse-image-edit" selected/);
  assert.match(imageEditor, /const paid = true/);
  assert.match(imageEditApi, /if \(prior\) return json/);
  assert.ok(imageEditApi.indexOf("if (prior) return json") < imageEditApi.indexOf("مدل رایگان Cloudflare برای ویرایش تصویر غیرفعال شده است"));
});

test("Prompt Lab uses Zharf Terra for free-to-user text prompts; Cloudflare and GPT Mini endpoints are retired", () => {
  assert.match(html, /const selectedModel="zharf-terra"/);
  assert.match(html, /slug:"prompt-understanding-terra"/);
  const promptPage = html.match(/<section class="page" id="page-prompt">([\s\S]*?)<\/section>/)?.[1] || "";
  assert.doesNotMatch(promptPage, /value="cloudflare-glm"|value="openrouter"|GPT-4o-mini/);
  assert.match(promptGlm, /code: "provider_retired"/);
  assert.match(promptGlm, /410, cors/);
  assert.match(promptLegacy, /مسیر قدیمی GPT-4o-mini بازنشسته شده است/);
  assert.match(promptLegacy, /410, cors/);
  assert.match(promptStagingLegacy, /code: "provider_retired"/);
  assert.match(promptStagingLegacy, /410, cors/);
  assert.match(promptTerra, /customer_charge_toman:0/);
  assert.match(promptTerra, /provider_cost_toman:providerCost/);
  assert.doesNotMatch(promptTerra, /armex_debit_credits|armex_credit_transactions/);
});
