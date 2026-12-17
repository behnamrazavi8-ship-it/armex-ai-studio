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
  assert.match(html, /id="wallet-payment-amount"/);
  assert.match(html, /id="wallet-bank-tracking"/);
  assert.match(html, /id="wallet-receipt-file"/);
  assert.match(html, /id="wallet-admin-review"/);
  assert.match(html, /تحلیل هوشمند بلافاصله پس از ثبت رسید آغاز می‌شود/);
  assert.match(html, /شارژ فقط پس از تأیید معتبر واریز انجام می‌شود/);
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
