# Payment receipt review: direction-safe OCR and five-minute decision SLA

## Scope of this isolated change
- Keep `main` as the only integration and release source.
- Separate payer/source card digits from payee/destination card digits in receipt OCR.
- Never use sender-card digits to evaluate the expected destination card.
- Show both extracted card fields in the protected admin analysis view.
- Add regression assertions for source/destination separation and ambiguity handling.

## Five-minute outcome requirement
The target is a user-visible outcome no later than five minutes after receipt submission:
1. **Verified paid** only after authoritative evidence of the transfer to the configured destination; then and only then may the existing settlement flow credit the wallet.
2. **Rejected** only for a definitive, evidence-backed failure (for example a confirmed wrong destination or invalid/duplicate receipt), with a reason shown to the user.
3. **Needs bank verification** if the receipt/OCR/provider result is ambiguous or unavailable. The system must not invent a successful payment or reject a legitimate transfer because OCR guessed the wrong card field.

Important limitation: the current manual card-to-card flow has no bank API or trusted destination-account feed. OCR is advisory and cannot prove that funds arrived. Therefore code alone cannot honestly guarantee a final paid/rejected bank outcome within five minutes until a reliable bank verification source or an accountable on-call review/notification mechanism is connected. This PR must not auto-approve or auto-reject based only on model confidence.

## Release gates
- Verify a reliable bank transaction verification source or approve an operational five-minute manual-review escalation path.
- Add server-side deadline tracking and alert/escalation with durable state before claiming the SLA is enforced.
- Test duplicate submissions, wrong destination, source/destination reversal, unreadable card digits, OCR timeout, and late reviewer action.
- No production database, secrets, payment orders, wallet balances, Edge Function deployments, or migrations are changed by this PR.
