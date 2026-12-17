import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("wallet keeps separate image-gift and paid toman balances", async () => {
  const migration = await read("supabase/migrations/20261207110000_lokal_wallet_toman_buckets.sql");
  const api = await read("supabase/functions/armex-api/index.ts");
  const html = await read("index.html");
  assert.match(migration, /image_gift_balance_toman/);
  assert.match(migration, /balance \* 100/);
  assert.match(migration, /image_gift_debited/);
  assert.match(migration, /paid_debited/);
  assert.match(api, /image_gift_balance_toman/);
  assert.match(html, /اعتبار هدیه و پاداش دعوت/);
  assert.match(html, /موجودی شارژشده/);
});

test("signup gifts are disabled while the 20,000-toman referral reward remains", async () => {
  const activation = await read("supabase/migrations/20261217113538_remove_signup_bonus_keep_referral_rewards.sql");
  const disabled = await read("supabase/migrations/20261217114424_disable_legacy_signup_bonus_grants.sql");
  const grant = disabled.match(/CREATE OR REPLACE FUNCTION public\.armex_grant_credits[\s\S]*?\$function\$;/i)?.[0] || "";
  const legacy = disabled.match(/CREATE OR REPLACE FUNCTION public\.process_credit_transaction[\s\S]*?\$function\$;/i)?.[0] || "";
  const html = await read("index.html");
  assert.doesNotMatch(activation, /signup_bonus|armex_grant_credits\(\s*p_user_id/i);
  assert.match(activation, /20000/);
  assert.match(activation, /'referral_bonus'/);
  assert.match(grant, /p_type = 'signup_bonus'/);
  assert.match(grant, /Signup bonus is disabled/);
  assert.match(grant, /p_type = 'referral_bonus'/);
  assert.doesNotMatch(legacy, /'signup_bonus'/);
  assert.match(legacy, /'referral_bonus'/);
  assert.match(html, /۲۰٬۰۰۰ تومان هدیهٔ مخصوص تولید تصویر/);
  assert.doesNotMatch(html, /اعتبار هدیه خود را دریافت کن|هدیهٔ اولیه|۵۰٬۰۰۰ تومانی/);
});

test("Smart Chat remains free regardless of wallet balance", async () => {
  const api = await read("supabase/functions/armex-api/index.ts");
  assert.match(api, /const chatCreditCost = 0/);
  assert.match(api, /Smart Chat text \+ analysis free|Smart Chat is free to the user/);
});

test("wallet distinguishes total funds from video-spendable paid balance", async () => {
  const html = await read("index.html");
  const migration = await read("supabase/migrations/20261207110000_lokal_wallet_toman_buckets.sql");
  assert.match(html, /id="walletTotalBalance"/);
  assert.match(html, /id="walletVideoSpendable"/);
  assert.match(html, /قابل‌استفاده برای ویدئو/);
  assert.match(html, /اعتبار هدیه و پاداش دعوت در جمع کل نمایش داده می‌شود/);
  assert.match(html, /Number\(gift\)\+Number\(paid\)/);
  assert.match(migration, /if v_balance < p_amount then return false/);
  assert.match(migration, /'wallet_bucket', 'paid'/);
});
