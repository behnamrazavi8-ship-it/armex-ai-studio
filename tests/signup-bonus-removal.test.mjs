import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261217113538_remove_signup_bonus_keep_referral_rewards.sql", import.meta.url),
  "utf8",
);
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("new user activation no longer grants a signup bonus", () => {
  const activation = migration.match(/CREATE OR REPLACE FUNCTION public\\.armex_activate_user[\\s\\S]*?\\$function\\$;/i)?.[0] || "";
  assert.ok(activation);
  assert.doesNotMatch(activation, /signup_bonus|armex_grant_credits\\(\\s*p_user_id/i);
  assert.match(activation, /'referral_bonus'/i);
  assert.match(activation, /20000/);
});

test("legacy profile creation remains, without the 500-credit signup grant", () => {
  const handler = migration.match(/CREATE OR REPLACE FUNCTION public\\.handle_new_user[\\s\\S]*?\\$function\\$;/i)?.[0] || "";
  assert.ok(handler);
  assert.match(handler, /INSERT INTO public\\.profiles/i);
  assert.match(handler, /NEW\\.id[\\s\\S]*?0/i);
  assert.doesNotMatch(handler, /process_credit_transaction|signup_bonus|500/);
});

test("the public signup flow no longer promises a gift, while referral rewards remain", () => {
  assert.doesNotMatch(html, /اعتبار هدیه خود را دریافت کن|هدیهٔ اولیه|۵۰٬۰۰۰ تومانی/);
  assert.doesNotMatch(html, /wallet-payexa-sandbox|payexa-sandbox/i);
  assert.match(html, /۲۰٬۰۰۰ تومان هدیهٔ مخصوص تولید تصویر/);
  assert.match(html, /auth-referral-code/);
});
