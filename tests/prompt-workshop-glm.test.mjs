import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeSemanticPromptIR } from "../supabase/functions/prompt-understanding-glm/validate-ir.mjs";

const endpoint = await readFile(new URL("../supabase/functions/prompt-understanding-glm/index.ts", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const config = await readFile(new URL("../lokal-config.js", import.meta.url), "utf8");
const productionEndpoint = await readFile(new URL("../supabase/functions/prompt-understanding/index.ts", import.meta.url), "utf8");
const supabaseConfig = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("Cloudflare GLM Prompt Workshop endpoint is retired before provider invocation", () => {
  assert.match(endpoint, /code: "provider_retired"/);
  assert.match(endpoint, /}, 410, cors\)/);
  assert.ok(endpoint.indexOf("provider_retired") < endpoint.indexOf("const configuredAccountId"));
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
  assert.match(endpoint, /GLM-4\.7-Flash is retired/);
  assert.match(endpoint, /No paid fallback is enabled/);
  assert.doesNotMatch(endpoint, /OPENROUTER_API_KEY|OPENROUTER_URL/);
});

test("Prompt Workshop uses Zharf Terra only and disables free GLM and GPT-4o-mini choices", () => {
  assert.match(html, /id="promptModel"/);
  assert.match(html, /value="zharf-terra" selected>GPT-6\.1 Terra/);
  assert.match(html, /const selectedModel="zharf-terra"/);
  const promptPage = html.match(/<section class="page" id="page-prompt">([\s\S]*?)<\/section>/)?.[1] || "";
  assert.doesNotMatch(promptPage, /value="cloudflare-glm"|value="openrouter"|GPT-4o-mini/);
  assert.match(html, /slug:"prompt-understanding-terra"/);
  assert.match(html, /promptReferenceImageButton" type="button" disabled/);
  assert.match(html, /modelProvider/);
  assert.match(html, /promptWorkshopSupabaseUrl/);
  const activePrompt = html.slice(html.indexOf('window.addEventListener("lokal:generate-ai-prompt"')).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(activePrompt, /slug:"prompt-understanding-terra"/);
  assert.doesNotMatch(activePrompt, /slug:"prompt-understanding"|prompt-understanding-glm/);
  assert.match(productionEndpoint, /مسیر قدیمی GPT-4o-mini بازنشسته شده است/);
  assert.match(productionEndpoint, /410, cors/);
});

test("browser config routes Terra to Production or Staging using public publishable keys only", () => {
  assert.match(config, /productionPromptWorkshopHost = \["lokal-ai\.net", "www\.lokal-ai\.net"\]/);
  assert.match(config, /promptWorkshopSupabaseUrl: productionPromptWorkshopHost \? "https:\/\/znendbwkmcldttugvwnr\.supabase\.co" : "https:\/\/pismnyrbbdrreugpxjcj\.supabase\.co"/);
  assert.match(config, /promptWorkshopSupabaseAnonKey: productionPromptWorkshopHost \? "sb_publishable_/);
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


test("GLM prompt engineering is a separate second stage built from the full semantic analysis", () => {
  assert.match(endpoint, /Stage 2: synthesize an expert production prompt/);
  assert.match(endpoint, /Complete Semantic Prompt IR v1 analysis \(JSON\):/);
  assert.match(endpoint, /senior visual prompt engineer/);
  assert.match(endpoint, /subject hierarchy, spatial staging, scale and proportions, viewpoint, framing, perspective, depth/);
  assert.match(endpoint, /material response, color relationships, atmosphere, and visual style/);
  assert.match(endpoint, /Use the original request as the source of truth/);
  assert.match(endpoint, /synthesisUsage\.prompt_tokens/);
  assert.match(endpoint, /synthesisUsage\.completion_tokens/);
  assert.match(endpoint, /synthesisUsage\.total_tokens/);
  assert.match(endpoint, /synthesisUsage\.cost/);
  assert.doesNotMatch(endpoint, /VEHICLE IDENTITY, TUNER AND BODY-CONFIGURATION FIDELITY/);
});


test("GLM models independent scene entities separately and scopes attributes and relationships correctly", () => {
  assert.match(endpoint, /ENTITY GRAPH AND ATTRIBUTE SCOPE/);
  assert.match(endpoint, /Every independently identifiable person, animal, object, product, vehicle, or other concrete scene entity must receive its own subjects\[\] entry/);
  assert.match(endpoint, /Never place a separate object, product, accessory, or prop in another subject's attributes/);
  assert.match(endpoint, /Distinguish a container or designed surface from the independent contents it contains/);
  assert.match(endpoint, /Scope every modifier to the correct entity/);
  assert.match(endpoint, /Record requested global design treatment separately from object-specific attributes/);
});

test("GLM performs a general semantic fidelity review before returning the final prompt", () => {
  assert.match(endpoint, /SILENT SEMANTIC AND PROMPT QUALITY REVIEW/);
  assert.match(endpoint, /Entity coverage/);
  assert.match(endpoint, /Attribute scope/);
  assert.match(endpoint, /Relationship integrity/);
  assert.match(endpoint, /Cross-output consistency/);
  assert.match(endpoint, /Media suitability/);
});


test("GLM preserves the user's lexical object identity and does not invent an enclosing container", () => {
  assert.match(endpoint, /LEXICAL IDENTITY AND OBJECT-FORM FIDELITY/);
  assert.match(endpoint, /Preserve the identity and physical form expressed by the user's actual head noun/);
  assert.match(endpoint, /Do not infer an enclosed container merely because the user says that other objects are "inside"/);
  assert.match(endpoint, /must remain a glass board\/panel with the items arranged within its described area/);
  assert.match(endpoint, /must not become a glass display case\/showcase unless the user explicitly asks for a display case/);
  assert.match(endpoint, /Do not use a more specific English noun in generation_prompt than the source wording supports/);
});


test("GLM uses native reasoning with a bounded JSON completion budget", () => {
  assert.match(endpoint, /GENERAL REASONING PROTOCOL/);
  assert.match(endpoint, /Use your native reasoning capability internally/);
  assert.match(endpoint, /Do not expose chain-of-thought or private analysis/);
  assert.match(endpoint, /max_completion_tokens: 4096/);
  // Keep native thinking disabled: the previous enabled mode repeatedly
  // consumed the full provider timeout without returning response headers.
  // The structured semantic protocol remains in SYSTEM_PROMPT; this test
  // protects the responsive configuration rather than requiring hidden reasoning.
  assert.match(endpoint, /chat_template_kwargs: \{ enable_thinking: false, clear_thinking: true \}/);
  assert.match(endpoint, /thinking caused provider requests to consume the full 55s timeout/);
  assert.match(endpoint, /response_format: \{ type: "json_object" \}/);
  assert.match(endpoint, /stream: false/);
});

test("GLM preserves scene-level palette colors without leaking them onto individual objects", () => {
  assert.match(endpoint, /every explicitly requested scene-level or subject-level color/);
  assert.match(endpoint, /overall color theme\/palette belongs in color_palette/);
  assert.match(endpoint, /a global black theme does not recolor every object/);
  assert.match(endpoint, /Never leave color_palette empty when the user explicitly specifies the overall palette\/theme colors/);
});


test("GLM does not invent generic negative constraints or unnecessary assumptions", () => {
  assert.match(endpoint, /Constraint provenance is strict/);
  assert.match(endpoint, /Never add stock image-prompt negatives/);
  assert.match(endpoint, /Do not infer a board's exact construction merely because it is common/);
  assert.match(endpoint, /Assumption necessity audit/);
  assert.match(endpoint, /Constraint provenance audit/);
});

test("GLM protects compound-noun translation and rejects speculative scene staging", () => {
  assert.match(endpoint, /«سیگار برگ» means "cigar", not "cigarette"/);
  assert.match(endpoint, /compound nouns and distinguishing modifiers/);
  assert.match(endpoint, /Never invent unrelated props or a different construction/);
  assert.match(endpoint, /Detail-impact audit/);
  assert.match(endpoint, /Lexical translation audit/);
  assert.doesNotMatch(endpoint, /normally write 70–130 words/);
  assert.match(endpoint, /do not pad to a target word count/);
});


test("GLM allows sensible inference and low-impact creative completion without changing core intent", () => {
  assert.match(endpoint, /Distinguish three levels when filling gaps/);
  assert.match(endpoint, /low-impact creative completion/);
  assert.match(endpoint, /unqualified "dollar" as US dollars/);
  assert.match(endpoint, /open or closed/);
  assert.match(endpoint, /without changing the requested subject's identity, core concept, relationships, or explicit constraints/);
  assert.match(endpoint, /Detail-impact audit/);
  assert.match(endpoint, /do not treat every unspecified attribute as forbidden/);
});

test("GLM assumptions are normalized across common model output shapes without inventing facts", () => {
  const source = {
    version: "1.0",
    assumptions: [
      "A minimal assumption stated as a string",
      { assumption: "An alternate field name", reason: "A model-provided reason", confidence: 0.7 },
      { value: "Extra metadata is not part of the v1 contract", basis: "Explicit basis", confidence: 0.9 },
      { unexpected: "No usable assumption text" },
    ],
  };
  const normalized = normalizeSemanticPromptIR(source);
  assert.deepEqual(normalized.assumptions, [
    {
      value: "A minimal assumption stated as a string",
      basis: "The model did not provide a basis; retain this only as an uncertain assumption.",
    },
    { value: "An alternate field name", basis: "A model-provided reason" },
    { value: "Extra metadata is not part of the v1 contract", basis: "Explicit basis" },
    { unexpected: "No usable assumption text" },
  ]);
  assert.equal(source.assumptions[0], "A minimal assumption stated as a string");
});

test("GLM assumptions normalization leaves unrelated IR fields unchanged", () => {
  const source = { version: "1.0", subjects: [{ name: "car" }], assumptions: [] };
  const normalized = normalizeSemanticPromptIR(source);
  assert.deepEqual(normalized.subjects, source.subjects);
  assert.deepEqual(normalized.assumptions, []);
});


test("Production Prompt Intelligence accepts HTTPS Cloudflare Pages preview subdomains without allowing arbitrary origins", () => {
  assert.match(productionEndpoint, /parsed\.protocol === "https:"[\s\S]*?hostname\.endsWith\("\.armex-ai-studio\.pages\.dev"\)/);
  assert.match(productionEndpoint, /hostname === "armex-ai-studio\.pages\.dev"/);
});
