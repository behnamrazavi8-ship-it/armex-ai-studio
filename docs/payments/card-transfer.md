# LOKAL AI card-to-card wallet top-ups

## User flow

1. The authenticated user enters the amount paid in toman, an optional bank tracking number, and a required JPG/PNG/WebP receipt image (maximum 5 MiB).
2. The server converts toman to IRR and calculates credits using the existing `PAYMENT_IRR_PER_CREDIT` setting. The browser never supplies the credit amount.
3. The receipt is uploaded through a short-lived signed upload URL into the private `payment-receipts` bucket.
4. The server verifies the file signature and size, computes SHA-256, rejects exact duplicate receipt files, and runs advisory OCR using the existing `OPENROUTER_API_KEY`.
5. The OCR result is stored as review evidence. It never approves a payment or grants credits.
6. The payment remains pending until the designated administrator checks the bank transfer and approves it. The existing `armex_review_payment_order` RPC grants the calculated credits atomically and idempotently.

## Production Edge Function secrets

Configure these in Supabase Dashboard → ARMEX-CORE → Edge Functions → Secrets:

- `PAYMENT_BANK_CARD_NUMBER`: the 16-digit destination card number (digits only).
- `PAYMENT_BANK_ACCOUNT_NAME`: Unicode-tagged Persian value:
  `unicode:0645 062d 0645 062f 0020 062c 0648 0627 062f 0020 062c 0639 0641 0631 06cc`
- `PAYMENT_BANK_NAME`: Unicode-tagged Persian value:
  `unicode:0645 0644 06cc`
- `PAYMENT_IRR_PER_CREDIT`: preserve the existing wallet conversion value. If absent, top-ups and video billing fail closed until the product's credit rate is explicitly configured.
- `OPENROUTER_API_KEY`: existing server-side key; never expose it to the browser.

The production administrator is authorized through the Auth user's `app_metadata.lokal_payment_admin=true` flag. The API checks that flag through the Auth Admin API; no administrator UUID is embedded in browser code.

## Security and review

- The receipt bucket is private and limited to 5 MiB; only JPEG, PNG, and WebP are accepted by the bank-transfer API.
- Receipt objects are user-scoped and uploaded through signed URLs.
- Exact duplicate receipt bytes are rejected by a unique SHA-256 index.
- Optional bank tracking numbers use the existing unique transaction-reference index.
- OCR amount, tracking, destination-card, and confidence checks are hints for the reviewer only.
- The admin must independently confirm the transfer in the bank account before approving.
- A rejected receipt never grants credits. A repeated approval cannot grant credits twice.

## Operational note

The user-facing confirmation says review is normally completed within 30 minutes. This is a service target, not an automatic crediting timer; the wallet is credited only after an administrator approves the bank transfer.
