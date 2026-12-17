import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const activationMigration = await readFile(
  new URL("../supabase/migrations/20261217113538_remove_signup_bonus_keep_referral_rewards.sql", import.meta.url),
  "utf8",
);
const disableMigration = await readFile(
  new URL("../supabase/migrations/20261217114424_disable_legacy_signup_bonus_grants.sql", import.meta.url),
  "utf8",
);
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("new user activation no longer grants a signup gift, and referrals remain", () => {
  const activation = activationMigration.match(/CREATE OR REPLACE FUNCTION public\.armex_activate_user[\s\S]*?\$function\$;/i)?.[0] || "";
  assert.ok(activation);
  assert.doesNotMatch(activation, /signup_bonus|armex_grant_credits\(\s*p_user_id/i);
  assert.match(activation, /'referral_bonus'/i);
  assert.match(activation, /20000/);
});

test("legacy profile creation remains, without the 500-credit signup grant", () => {
  const handler = activationMigration.match(/CREATE OR REPLACE FUNCTION public\.handle_new_user[\s\S]*?\$function\$;/i)?.[0] || "";
  assert.ok(handler);
  assert.match(handler, /INSERT INTO public\.profiles/i);
  assert.match(handler, /NEW\.id[\s\S]*?0/i);
  assert.doesNotMatch(handler, /process_credit_transaction|signup_bonus|500/);
});

test("wallet grant APIs reject signup bonuses but keep referral rewards", () => {
  const grant = disableMigration.match(/CREATE OR REPLACE FUNCTION public\.armex_grant_credits[\s\S]*?\$function\$;/i)?.[0] || "";
  const legacy = disableMigration.match(/CREATE OR REPLACE FUNCTION public\.process_credit_transaction[\s\S]*?\$function\$;/i)?.[0] || "";
  assert.ok(grant && legacy);
  assert.match(grant, /IF p_type = 'signup_bonus' THEN[\s\S]*?RAISE EXCEPTION 'Signup bonus is disabled'/i);
  assert.match(grant, /IF p_type = 'referral_bonus' THEN/i);
  assert.doesNotMatch(grant, /p_type in \('signup_bonus',\s*'referral_bonus'\)/i);
  assert.doesNotMatch(legacy, /'signup_bonus'|Signup bonus/i);
  assert.match(legacy, /'referral_bonus'/i);
  assert.match(legacy, /Referral bonus must be 200 credits/i);
});

test("the public signup flow no longer promises a gift, while referral rewards remain", () => {
  assert.doesNotMatch(html, /اعتبار هدیه خود را دریافت کن|هدیهٔ اولیه|۵۰٬۰۰۰ تومانی/);
  assert.doesNotMatch(html, /wallet-payexa-sandbox|payexa-sandbox/i);
  assert.match(html, /۲۰٬۰۰۰ تومان هدیهٔ مخصوص تولید تصویر/);
  assert.match(html, /auth-referral-code/);
});
