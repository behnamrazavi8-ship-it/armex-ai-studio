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

test("support assistant does not write conversations, usage, wallet, or other database records", () => {
  assert.ok(start >= 0 && end > start, "support handler boundaries must exist");
  for (const forbidden of [".from(", ".rpc(", ".insert(", ".upsert(", ".update(", ".delete("]) {
    assert.equal(handler.includes(forbidden), false, "unexpected persistence operation: " + forbidden);
  }
});

test("support assistant uses the existing server-side OpenRouter model and bounded output", () => {
  assert.ok(handler.includes('Authorization: "Bearer " + openRouterKey'));
  assert.ok(handler.includes("model: DEFAULT_MODEL"));
  assert.ok(handler.includes("max_tokens: 900"));
  assert.ok(api.includes('const DEFAULT_MODEL = "openai/gpt-4o-mini"'));
});

test("assistant UI renders model output as text, not executable markup", () => {
  assert.ok(ui.includes("body.textContent = content"));
  assert.ok(ui.includes("history.slice(-8)"));
  assert.ok(html.includes('id="lokal-support-input" maxlength="4000"'));
});
