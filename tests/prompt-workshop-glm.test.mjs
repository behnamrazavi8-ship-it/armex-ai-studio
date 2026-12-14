import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const endpoint = await readFile(new URL("../supabase/functions/prompt-understanding-glm/index.ts", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const config = await readFile(new URL("../lokal-config.js", import.meta.url), "utf8");
const productionEndpoint = await readFile(new URL("../supabase/functions/prompt-understanding/index.ts", import.meta.url), "utf8");
const supabaseConfig = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("GLM experiment is isolated behind its own Staging-only Edge Function and dedicated secret", () => {
  assert.match(endpoint, /PROMPT_WORKSHOP_CLOUDFLARE_API_TOKEN/);
  assert.match(endpoint, /CLOUDFLARE_ACCOUNT_ID/);
  assert.match(endpoint, /configuredAccountId\.replace\(\/\^ID\(\?=\[0-9a-f\]\{32\}\$\)\/i, ""\)/);
  assert.match(endpoint, /!\/\^\[0-9a-f\]\{32\}\$\/i\.test\(accountId\)/);
  assert.match(endpoint, /CLOUDFLARE_CHAT_URL \+ "\/" \+ accountId \+ "\/ai\/v1\/chat\/completions"/);
  assert.match(endpoint, /@cf\/zai-org\/glm-4\.7-flash/);
  assert.match(endpoint, /\/ai\/v1\/chat\/completions/);
  assert.doesNotMatch(endpoint, /OPENROUTER|openrouter\.ai/);
  assert.match(endpoint, /verifyProductionUser\(request\)/);
  assert.match(endpoint, /consume_prompt_intelligence_quota/);
  assert.match(supabaseConfig, /\[functions\.prompt-understanding-glm\][\s\S]*?verify_jwt = false/);
});

test("GLM path fails closed for reference images and never falls back to another provider", () => {
  assert.match(endpoint, /GLM-4\.7-Flash is text-only/);
  assert.match(endpoint, /No paid fallback is enabled/);
  assert.doesNotMatch(endpoint, /OPENROUTER_API_KEY|OPENROUTER_URL/);
});

test("Prompt Workshop keeps GPT-4o-mini as default and routes only explicit GLM selection to Staging", () => {
  assert.match(html, /id="promptModel"/);
  assert.match(html, /value="openrouter" selected>GPT-4o-mini/);
  assert.match(html, /value="cloudflare-glm"/);
  assert.match(html, /prompt-understanding-glm/);
  assert.match(html, /modelProvider/);
  assert.match(html, /promptWorkshopSupabaseUrl/);
  assert.match(html, /config\.supabaseUrl,key:config\.supabaseAnonKey,slug:"prompt-understanding"/);
  assert.match(productionEndpoint, /createSupabaseContext\(request, \{ auth: "user" \}\)/);
});

test("browser config contains only the Staging public key, never the Cloudflare token", () => {
  assert.match(config, /promptWorkshopSupabaseUrl: "https:\/\/pismnyrbbdrreugpxjcj\.supabase\.co"/);
  assert.match(config, /promptWorkshopSupabaseAnonKey: "sb_publishable_/);
  assert.doesNotMatch(config, /PROMPT_WORKSHOP_CLOUDFLARE_API_TOKEN|CLOUDFLARE_API_TOKEN/);
  assert.match(config, /supabaseUrl: "https:\/\/znendbwkmcldttugvwnr\.supabase\.co"/);
});

test("GLM preserves input-language Semantic IR and returns a separate requested-language generation prompt", () => {
  assert.match(endpoint, /exactly two top-level keys: "semantic_ir" and "generation_prompt"/);
  assert.match(endpoint, /Requested output language for generation_prompt/);
  assert.match(endpoint, /const wrapped = Boolean\(responseRecord && "semantic_ir" in responseRecord\)/);
  assert.match(endpoint, /generation_prompt: generationPrompt \|\| null/);
  assert.match(endpoint, /LANGUAGE CONSISTENCY IS REQUIRED/);
});

test("GLM receives selected visual style and aspect ratio and is instructed to produce a detailed, constraint-faithful prompt", () => {
  assert.match(endpoint, /Requested visual style \(must be reflected in the result\)/);
  assert.match(endpoint, /Requested aspect ratio \/ framing \(must be reflected in the result\)/);
  assert.match(endpoint, /PROMPT ENRICHMENT/);
  assert.match(endpoint, /readable or pseudo text/);
  assert.match(endpoint, /Do not invent extra people, vehicles, props/);
});
