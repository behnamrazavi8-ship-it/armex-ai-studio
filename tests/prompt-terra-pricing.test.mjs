import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

const [html, config, terra, migration] = await Promise.all([
  read("index.html"),
  read("lokal-config.js"),
  read("supabase/functions/prompt-understanding-terra/index.ts"),
  read("supabase/migrations/20261216130841_prompt_terra_independent_pricing_ledger.sql"),
]);

test("GPT-6.1 Terra is the only Prompt Lab inference model and is free to the user", () => {
  const promptPage = html.match(/<section class="page" id="page-prompt">([\s\S]*?)<\/section>/)?.[1] || "";
  assert.match(promptPage, /value="zharf-terra" selected>GPT-6\.1 Terra/);
  assert.doesNotMatch(promptPage, /cloudflare-glm|openrouter|GPT-4o-mini|GLM-4\.7/);
  assert.match(html, /const selectedModel="zharf-terra"/);
  assert.match(html, /slug:"prompt-understanding-terra"/);
  assert.match(html, /مدل تجاری ژرف/);
  assert.match(html, /رایگان برای کاربر/);
});

test("Terra routes production domains to Production and Preview domains to Staging", () => {
  assert.match(config, /productionPromptWorkshopHost = \["lokal-ai\.net", "www\.lokal-ai\.net"\]/);
  assert.match(config, /promptWorkshopSupabaseUrl: productionPromptWorkshopHost \? "https:\/\/znendbwkmcldttugvwnr\.supabase\.co" : "https:\/\/pismnyrbbdrreugpxjcj\.supabase\.co"/);
  assert.match(config, /promptWorkshopSupabaseAnonKey: productionPromptWorkshopHost \?/);
  assert.match(html, /url:config\.promptWorkshopSupabaseUrl,key:config\.promptWorkshopSupabaseAnonKey,slug:"prompt-understanding-terra"/);
  assert.match(terra, /PRODUCTION_SUPABASE_URL/);
  assert.match(terra, /Deno\.env\.get\("SUPABASE_URL"\)/);
  assert.match(terra, /PRODUCTION_SUPABASE_ANON_KEY/);
  assert.match(terra, /Deno\.env\.get\("SUPABASE_ANON_KEY"\)/);
  assert.match(terra, /SUPABASE_PUBLISHABLE_KEYS/);
  assert.match(terra, /SUPABASE_PUBLISHABLE_KEY/);
  assert.match(terra, /SUPABASE_SECRET_KEY/);
});

test("Terra has its own live token pricing, accepted quote ceiling, and actual-cost settlement", () => {
  assert.match(terra, /const MODEL = "gpt-6\.1-terra"/);
  assert.match(terra, /GET \/v1\/models/);
  assert.match(terra, /prompt_per_1m_tokens/);
  assert.match(terra, /completion_per_1m_tokens/);
  assert.match(terra, /const MARKUP = 1\.5/);
  assert.match(terra, /action === "quote"/);
  assert.match(terra, /quote_max_toman/);
  assert.match(terra, /usage\.cost_zharf/);
  assert.match(terra, /if \(first\.costZharf === null\) throw new Error\("TERRA_PROVIDER_COST_MISSING"\)/);
  assert.match(terra, /if \(second\.costZharf === null\) throw new Error\("TERRA_PROVIDER_COST_MISSING"\)/);
  assert.match(terra, /acceptedProviderCeiling = Number\(quote\.quoteMax\) \/ MARKUP/);
  assert.match(terra, /customer_charge_toman:0/);
  assert.match(terra, /lokal_profit_toman:0/);
  assert.doesNotMatch(terra, /customer_charge_toman:customerCharge/);
});

test("Terra accounting is isolated from the existing Prompt Intelligence and wallet ledgers", () => {
  assert.match(terra, /\/rest\/v1\/prompt_terra_usage/);
  assert.doesNotMatch(terra, /armex_debit_credits|armex_grant_credits|armex_credit_transactions|armex_usage/);
  assert.match(migration, /create table if not exists public\.prompt_terra_usage/);
  assert.match(migration, /unique \(user_id, request_id\)/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on table public\.prompt_terra_usage from anon, authenticated/);
  assert.match(migration, /grant all on table public\.prompt_terra_usage to service_role/);
});

test("Terra prompt generation hides all pricing and approval UI while preserving internal quote validation", () => {
  assert.equal(html.includes("window.confirm("), false);
  assert.equal(html.includes("سقف هزینه این درخواست"), false);
  assert.equal(html.includes("quote_max_toman"), false);
  assert.equal(html.includes("customer_charge_toman"), false);
  assert.equal(html.includes("هزینه ژرف:"), false);
  assert.equal(html.includes("سود لوکال:"), false);
  assert.equal(html.includes("مبلغ محاسبه‌شده:"), false);
  assert.equal(html.includes('action:"quote"'), true);
  assert.equal(html.includes("quote.quote_token"), true);
  assert.equal(html.includes('action:"generate",quote_token:quote.quote_token'), true);
  assert.equal(html.includes("تحلیل با موفقیت انجام شد"), true);
});

 
test("Terra Prompt Builder distinguishes reference-video editing and preserves source-video intent", () => {
  assert.match(terra, /body\.operation_type === "reference_video_edit"/);
  assert.match(terra, /operationType === "reference_video_edit"/);
  assert.match(terra, /reference-video editing, not text-to-video generation/);
  assert.match(terra, /Preserve the source video, subject identity, temporal continuity/);
  assert.match(terra, /operationType,outputLanguage/);
});
