import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
const ui = await readFile(new URL("../modules/support-assistant/support-assistant.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const start = api.indexOf("const handleSupportAssistant = async");
const end = api.indexOf("const handle = async (request: Request)", start);
const handler = api.slice(start, end);

test("support assistant is exposed only through the authenticated armex-api action", () => {
  assert.ok(api.includes('if (body.action === "support_assistant")'));
  assert.ok(api.includes('createSupabaseContext(request, { auth: "user" })'));
});

test("admin mode requires the server-managed payment-admin app metadata flag", () => {
  assert.ok(handler.includes("data.user?.app_metadata?.lokal_payment_admin === true"));
  assert.ok(handler.includes('return fail("Admin assistant access is not enabled for this account", 403, cors)'));
});

test("support requests have a server-side hourly cap and usage/cost attribution without transcripts", () => {
  assert.ok(handler.includes(".from(\"armex_usage\")"));
  assert.ok(handler.includes(".select(\"id\", { count: \"exact\", head: true })"));
  assert.ok(handler.includes("(recentSupportCalls ?? 0) >= 20"));
  assert.ok(handler.includes("usageRequestId"));
  assert.ok(handler.includes("actual_cost_usd: actualCost"));
  assert.ok(handler.includes("conversation_id: null"));
  assert.equal(handler.includes(".from(\"armex_messages\")"), false);
  assert.equal(handler.includes(".from(\"armex_conversations\")"), false);
  assert.equal(handler.includes(".from(\"armex_wallets\")"), false);
  assert.equal(handler.includes(".rpc("), false);
});

test("support assistant uses the existing server-side OpenRouter model and bounded output", () => {
  assert.ok(handler.includes('Authorization: "Bearer " + openRouterKey'));
  assert.ok(handler.includes("model: DEFAULT_MODEL"));
  assert.ok(handler.includes("max_tokens: 900"));
  assert.ok(api.includes('const DEFAULT_MODEL = "openai/gpt-4o-mini"'));
});

test("canonical production and isolated assistant preview origins stay allowlisted", () => {
  assert.ok(api.includes('"https://lokal-ai.net"'));
  assert.ok(api.includes('"https://www.lokal-ai.net"'));
  assert.ok(api.includes('"https://feat-lokal-assistant-support.armex-ai-studio.pages.dev"'));
  assert.ok(api.includes("...configured"));
});

test("assistant UI renders model output as text, not executable markup", () => {
  assert.ok(ui.includes("body.textContent = content"));
  assert.ok(ui.includes("history.slice(-8)"));
  assert.ok(html.includes('id="lokal-support-input" maxlength="4000"'));
});
