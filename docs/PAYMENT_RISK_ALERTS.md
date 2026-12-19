# LOKAL AI payment risk alerts

## Behavior
- Receipt OCR runs immediately during `submit_bank_receipt`; it is an initial extraction/check, not proof of settlement.
- Mismatched amount, tracking number, destination card, unavailable OCR, unreadable critical fields, low confidence, and duplicate receipt-image hashes are treated as review signals.
- Risky receipt analysis remains attached to the existing pending payment order and appears in the protected admin payment queue.
- The server attempts one transactional email alert for each submitted suspicious receipt. Email delivery failure does not fail receipt submission or approve/reject/credit a payment.
- Duplicate receipt-image attempts are alerted but are never auto-rejected or auto-approved by the model.
- Wallet credit still requires authoritative settlement confirmation and the existing explicit admin review action.

## Email provider configuration
This implementation uses the Resend HTTP API from the Supabase Edge Function. Configure these Edge Function secrets only after the release is approved:

- `RESEND_API_KEY`: Resend API key (server-side secret; never expose to browser).
- `PAYMENT_ALERT_EMAIL`: administrator's inbox for security alerts.
- `PAYMENT_ALERT_FROM`: sender address on a domain verified with Resend, e.g. `LOKAL AI <alerts@lokal-ai.net>`.

No secret, recipient address, or sender address is hard-coded. Until all three values are configured, alert delivery reports `not_configured`; the payment remains pending and its risk analysis stays visible in the admin queue. Delivery failures are logged server-side and shown in the admin analysis.

## Separate customer-support mailbox
Recommended public mailbox: `support@lokal-ai.net`. It should be a real mailbox for customer correspondence, separate from the administrator's private alert recipient. The Resend sender can be a verified domain address such as `alerts@lokal-ai.net`; it does not need to be the same inbox as the customer-support mailbox.

## Security
- Emails contain order ID, user ID, amount, risk reason codes, and only the last four card digits. No receipt image, signed storage URL, full card number, API key, or authentication token is sent.
- Email send has a 6.5-second timeout and does not change payment state.
- OCR output is untrusted. No automatic wallet credit or rejection is performed.
- No database schema, secret, production function, wallet balance, or payment status is changed by this PR.
