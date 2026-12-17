import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("card-to-card top-up uses server-calculated credits and request idempotency", async () => {
  const api = await read("supabase/functions/armex-api/payment-api.ts");
  const migration = await read("supabase/migrations/20261206225703_lokal_bank_receipt_review.sql");
  assert.doesNotMatch(api, /PAYMENT_IRR_PER_CREDIT/);
  assert.match(api, /amountToman \* 10/);
  assert.match(api, /const credits = amountToman/);
  assert.match(api, /PAYMENT_USD_PER_TOMAN/);
  assert.match(api, /const bankCardNumber = \(\): string => normalizeDigits\(/);
  assert.match(api, /bankCardNumber\(\)/);
  assert.match(api, /return decoded\?\.trim\(\) \|\| null/);
  assert.match(api, /request_id/);
  assert.match(api, /submitted_txid: tracking \|\| null/);
  assert.match(migration, /unique index if not exists armex_payment_orders_user_request_id_unique/);
});

test("receipt upload is private, image-only, size-limited, hashed, and idempotent", async () => {
  const api = await read("supabase/functions/armex-api/payment-api.ts");
  const migration = await read("supabase/migrations/20261206225703_lokal_bank_receipt_review.sql");
  assert.match(api, /const BUCKET = "payment-receipts"/);
  assert.match(api, /RECEIPT_MAX_BYTES = 5 \* 1024 \* 1024/);
  assert.match(api, /image\/jpeg/);
  assert.match(api, /image\/png/);
  assert.match(api, /image\/webp/);
  assert.match(api, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(api, /receipt_sha256/);
  assert.match(api, /receipt_submitted_at/);
  assert.match(api, /already_submitted/);
  assert.match(migration, /armex_payment_orders_receipt_sha256_unique/);
});

test("AI receipt extraction is advisory and never auto-credits a wallet", async () => {
  const api = await read("supabase/functions/armex-api/payment-api.ts");
  assert.match(api, /OPENROUTER_API_KEY/);
  assert.match(api, /openai\/gpt-4o-mini/);
  assert.match(api, /amount_match/);
  assert.match(api, /recipient_card_match/);
  assert.match(api, /sender_card_last4/);
  assert.match(api, /DESTINATION\/payee card/);
  assert.match(api, /MUST NEVER be copied into recipient_card_last4/);
  assert.match(api, /set the affected card field to null/);
  assert.match(api, /status: "manual_review"/);
  assert.match(api, /armex_review_payment_order/);
  assert.doesNotMatch(api.slice(api.indexOf("const analyzeReceipt"), api.indexOf("const validReceiptBytes")), /armex_grant_credits/);
  assert.match(api, /lokal_payment_admin/);
});

test("wallet UI submits receipt, displays history, and exposes a protected manual review queue", async () => {
  const html = await read("index.html");
  const module = await read("modules/wallet/wallet.js");
  const api = await read("supabase/functions/armex-api/index.ts");
  const paymentApi = await read("supabase/functions/armex-api/payment-api.ts");
  assert.match(html, /id="wallet-payment-amount"/);
  assert.match(html, /id="wallet-bank-tracking"/);
  assert.match(html, /id="wallet-receipt-file"/);
  assert.match(html, /id="wallet-admin-review"/);
  assert.match(html, /href="mailto:support@lokal-ai\.net"/);
  assert.match(html, /پشتیبانی LOKAL AI/);
  assert.match(html, /تحلیل هوشمند بلافاصله پس از ثبت رسید آغاز می‌شود/);
  assert.doesNotMatch(api, /review_sla_minutes/);
  assert.match(paymentApi, /receipt_analysis: "immediate"/);
  assert.match(html, /بانک/);
  assert.match(module, /uploadToSignedUrl/);
  assert.match(module, /submit_bank_receipt/);
  const submitFlow = module.slice(module.indexOf("const submitReceipt"), module.indexOf("const setCryptoStatus"));
  assert.doesNotMatch(submitFlow, /action=payment_config/);
  assert.match(submitFlow, /action: "create_bank_payment"/);
  assert.match(module, /payment_history/);
  assert.match(module, /payment_admin_queue/);
  assert.match(module, /review_payment/);
  assert.match(module, /چهار رقم آخر کارت مبدأ/);
  assert.match(module, /window\.confirm/);
  assert.match(api, /submit_bank_receipt/);
});

test("PR57 Pages preview origin is explicitly allowed by the production API CORS policy", async () => {
  const api = await read("supabase/functions/armex-api/index.ts");
  assert.ok(api.includes("https://feat-payment-risk-email-aler.armex-ai-studio.pages.dev"));
});

test("suspicious receipt signals are persisted and trigger a server-side admin email attempt", async () => {
  const api = await read("supabase/functions/armex-api/payment-api.ts");
  const wallet = await read("modules/wallet/wallet.js");
  assert.match(api, /const classifyReceiptRisk/);
  assert.match(api, /amount_mismatch/);
  assert.match(api, /tracking_mismatch/);
  assert.match(api, /destination_card_mismatch/);
  assert.match(api, /duplicate_receipt_image/);
  assert.match(api, /payment_request_reused_with_different_amount_or_tracking/);
  assert.match(api, /duplicate_bank_tracking_number_or_request/);
  assert.match(api, /RESEND_API_KEY/);
  assert.match(api, /PAYMENT_ALERT_EMAIL/);
  assert.match(api, /PAYMENT_ALERT_FROM/);
  assert.match(api, /https:\/\/api\.resend\.com\/emails/);
  assert.match(api, /analysis\.admin_alert =/);
  assert.match(api, /receipt_analysis: analysis/);
  assert.match(wallet, /هشدار امنیتی/);
  assert.match(wallet, /ایمیل مدیر/);
  assert.doesNotMatch(api, /armex_review_payment_order\([\s\S]*decision: "approve"/);
});


test("Payexa integration is isolated to authenticated Sandbox probes and cannot credit the LOKAL wallet", async () => {
  const endpoint = await read("functions/api/payexa-sandbox.js");
  const html = await read("index.html");
  const wallet = await read("modules/wallet/wallet.js");
  assert.match(endpoint, /https:\/\/sandbox\.pexn\.ir\/v2\/payments/);
  assert.match(endpoint, /Bearer \\?\$\{PAYEXA_TEST_KEY\}/);
  assert.match(endpoint, /amount:\s*TEST_AMOUNT_IRR/);
  assert.match(endpoint, /TEST_AMOUNT_IRR = 500000/);
  assert.match(endpoint, /lokal_payment_admin/);
  assert.ok(endpoint.includes("const PAYMENT_ID = /^[A-Za-z0-9_-]{16,80}$/;"));
  assert.match(endpoint, /\/verify/);
  assert.match(endpoint, /Acknowledge the provider callback without consuming the one-time verification/);
  assert.match(endpoint, /status: 303/);
  assert.doesNotMatch(endpoint, /if \(requestUrl\.searchParams\.get\("callback"\) === "1"\)[\s\S]{0,400}verifyWithSandbox\(paymentId\)/);
  assert.doesNotMatch(endpoint, /armex_grant_credits|armex_wallets|armex_credit_transactions|functions\/v1\/armex-api/);
  assert.match(html, /id="wallet-payexa-sandbox-panel"/);
  assert.match(html, /id="wallet-payexa-sandbox-create"/);
  assert.match(wallet, /\/api\/payexa-sandbox/);
  assert.match(wallet, /PAYEXA_SANDBOX_PENDING_KEY/);
  assert.match(wallet, /هیچ کیف پولی شارژ نشده است/);
});
