# LOKAL AI manual payment setup (draft)

This payment flow is intentionally not enabled by default. It must be configured and tested in an isolated Supabase project before any production rollout.

## Server-side secrets

Configure these only as Supabase Edge Function secrets for `armex-api`. Never place them in `lokal-config.js`, browser JavaScript, GitHub source, or client storage.

- `PAYMENT_ADMIN_USER_ID`: the UUID of the single LOKAL AI owner account authorized to review payments.
- `PAYMENT_BANK_CARD_NUMBER`: bank card destination.
- `PAYMENT_BANK_ACCOUNT_NAME`: account holder name. For Persian names, if the dashboard or secret transport corrupts non-ASCII text, use the ASCII-only Unicode format below instead of pasting Persian characters directly.

### ASCII-only Unicode format for the account name

The backend accepts either a normal UTF-8 value (backwards compatible) or a tagged ASCII code-point sequence. The tagged format is:

`unicode:` followed by hexadecimal Unicode code points separated by single spaces.

For the currently intended account holder name, the value to enter in `PAYMENT_BANK_ACCOUNT_NAME` is:

```text
unicode:0628 0647 0646 0627 0645 0020 0627 062F 06CC 0628 0020 0631 0636 0648 06CC
```

The server strictly validates the sequence and converts it to Unicode before returning `account_name`. Malformed tagged values are treated as an unconfigured bank destination; they are not displayed as raw escape text. This format is only a transport-safe representation of the account name, not a payment-rate setting.

- Bank top-ups are denominated directly in toman: a verified ۱۰۰٬۰۰۰-toman transfer adds ۱۰۰٬۰۰۰ toman to the paid wallet. No `PAYMENT_IRR_PER_CREDIT` secret is used.
- `PAYMENT_BEP20_ADDRESS`: receiving address on BNB Smart Chain (BEP20).
- `PAYMENT_USD_PER_TOMAN`: USD value represented by one toman for manual crypto crediting. Keep crypto disabled until this value and the BNB rate are verified.
- `PAYMENT_BNB_USDT_RATE`: configured USD value of one BNB. This is a fixed operator-maintained rate; do not enable BNB submissions unless it is refreshed and disclosed appropriately.

If a required destination or pricing secret is missing, the corresponding payment method must remain unavailable. No default conversion rates are embedded in the code.

## Payment flow

1. A signed-in user creates a bank transfer request in toman or submits a BNB/USDT BEP20 transaction hash and amount.
2. Bank receipt uploads use short-lived signed upload tokens and the private `payment-receipts` bucket. The object path is scoped to the authenticated user ID.
3. Crypto transaction hashes are unique across orders; submitting the same hash twice is rejected.
4. Only the configured `PAYMENT_ADMIN_USER_ID` can list pending requests or approve/reject them.
5. Approval calls `armex_review_payment_order`. The order status change and `armex_grant_credits` run in one database transaction. A stable per-order idempotency key prevents duplicate credit grants.
6. Approved top-ups are credited to the paid wallet in toman. The paid wallet funds video from the first request and image generation after the image gift is exhausted.\n7. Crypto transfers are not automatically verified on-chain in this first version. The administrator must independently confirm the transaction, destination address, network, token, amount, and confirmations before approving.

## Required release gates

- Reconcile this draft migration against the exact Production schema and migration history.
- Apply and test it only in an isolated Supabase project first.
- Verify the separate image-gift and paid-wallet balances, the ۵٬۰۰۰-toman image debit, the ۱۰٬۰۰۰-toman video debit, and one-time referral rewards of ۲۰٬۰۰۰ toman per qualified invite.
- Verify that the configured owner UUID is the intended account.
- Set payment secrets only after the user explicitly authorizes the target environment.
- Test bank upload, duplicate TXID, non-admin denial, concurrent approval, rejection, and one-time credit grant.
- Keep PR #53 Draft and Production untouched until explicit release approval.
