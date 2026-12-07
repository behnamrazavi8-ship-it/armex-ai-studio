# Alpha video reconciliation (read-only)

## Purpose
The authenticated server action `alpha_video_reconcile` reads Alpha's latest generation list so an administrator can match LOKAL AI jobs whose provider submission timed out before the Alpha generation ID was persisted.

## Request
Call the existing Supabase Edge Function `armex-api` with an authenticated user access token:

```http
GET /functions/v1/armex-api?action=alpha_video_reconcile
Authorization: Bearer <user access token>
apikey: <Supabase publishable/anon key>
```

The caller must have `app_metadata.lokal_payment_admin === true`. The endpoint obtains `ALPHA_API_KEY` from Edge Function environment only; it is never accepted from the request and never returned.

## Behavior and safety
- Reads only `GET https://api.appalpha.ir/v1/generations`.
- Uses a 12-second request deadline.
- Filters results to model `video-wan22` and returns at most 50 entries.
- Returns only provider ID, model, allow-listed status, bounded prompt/cinematic prompt, and normalized timestamps.
- Does not return output URLs, provider error payloads, wallet balance, or credentials.
- Does not query or mutate LOKAL AI tables, reserve/refund credits, change job statuses, or submit/cancel provider jobs.
- A match is informational only. Any subsequent database reconciliation must be a separate, explicitly reviewed operation.

## Validation
Run `node --test tests/alpha-video-reconciliation.test.mjs` and the existing Alpha video contract test.
