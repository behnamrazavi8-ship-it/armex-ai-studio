import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("wallet uses separate image-gift and paid toman balances", async () => {
  const migration = await read("supabase/migrations/20261207110000_lokal_wallet_toman_buckets.sql");
  const api = await read("supabase/functions/armex-api/index.ts");
  const html = await read("index.html");
  assert.match(migration, /image_gift_balance_toman/);
  assert.match(migration, /balance \* 100/);
  assert.match(migration, /image_gift_debited/);
  assert.match(migration, /paid_debited/);
  assert.match(api, /image_gift_balance_toman/);
  assert.match(html, /هدیه تصویر/);
  assert.match(html, /موجودی شارژشده/);
});

test("image gift, image price, video price, and referral reward are isolated", async () => {
  const migration = await read("supabase/migrations/20261207110000_lokal_wallet_toman_buckets.sql");
  const api = await read("supabase/functions/armex-api/index.ts");
  const video = await read("supabase/functions/armex-api/alpha-video-api.ts");
  const html = await read("index.html");
  assert.match(migration, /50000/);
  assert.match(migration, /20000/);
  assert.match(migration, /'signup_bonus'/);
  assert.match(migration, /'referral_bonus'/);
  assert.match(api, /const IMAGE_CREDIT_COST = 5000/);
  assert.match(video, /const VIDEO_PRICE_TOMAN = 10_000/);
  assert.match(video, /const creditCost = \(\): number => VIDEO_PRICE_TOMAN/);
  assert.match(html, /هر تصویر: ۵٬۰۰۰ تومان/);
  assert.match(html, /۲۰٬۰۰۰ تومان هدیهٔ مخصوص تولید تصویر/);
});

test("Smart Chat remains free regardless of wallet balance", async () => {
  const api = await read("supabase/functions/armex-api/index.ts");
  assert.match(api, /const chatCreditCost = 0/);
  assert.match(api, /Smart Chat text \+ analysis free|Smart Chat is free to the user/);
});
