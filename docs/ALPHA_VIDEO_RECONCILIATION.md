# Alpha video reconciliation (read-only)

## Purpose
The authenticated server action `alpha_video_reconcile` reads Alpha's latest generation list and compares it with the authenticated administrator's own LOKAL AI jobs in `submission_unknown` whose `alpha_generation_id` is null.

## Request
Call the existing Supabase Edge Function `armex-api` with an authenticated user access token:

```http
GET /functions/v1/armex-api?action=alpha_video_reconcile
Authorization: Bearer <user access token>
apikey: <Supabase publishable/anon key>
```

The caller must have `app_metadata.lokal_payment_admin === true`. The handler receives the privileged `supabaseAdmin` client only after `createSupabaseContext(request, { auth: "user" })` validates the caller JWT. `ALPHA_API_KEY` is read only from Edge Function environment; it is never accepted from the request or returned.

## Matching behavior
- Reads Alpha's `GET https://api.appalpha.ir/v1/generations` with a 12-second deadline.
- Filters to model `video-wan22`, normalizes provider timestamps, and returns at most 50 provider generations.
- Reads at most 20 unresolved local jobs belonging to the authenticated admin user; it does not inspect other users' jobs.
- Produces informational candidates using a maximum eight-minute timestamp delta, prompt token overlap, nearest-candidate separation, and duplicate-provider-ID checks.
- `likely` means a unique nearest candidate with at least 0.2 prompt-token similarity; timestamp alone is never enough because the Alpha API key may be shared across users. `ambiguous` and `no_candidate` are not safe to auto-apply.
- Provider `completed` is normalized to `ready` for display.

## Safety
- This endpoint is read-only: it does not update/insert/delete local rows, call wallet RPCs, reserve/refund credits, change job statuses, or submit/cancel provider jobs.
- Returns bounded prompt text, provider IDs, model, allow-listed status, normalized timestamps, and limited candidate metadata only.
- Does not return provider output URLs, provider error payloads, wallet balances, or credentials.
- A likely match is still informational. Any persistence, status change, or financial adjustment requires a separate reviewed operation and explicit authorization.

## Validation
Run `node --test tests/alpha-video-reconciliation.test.mjs` in the repository CI environment.