# Banana AI video provider integration

This is an additive provider integration for the dedicated T2V and V2V tools. It does not replace Alpha AI / Wan 2.2 I2V.

## Official provider contract

- Base URL: `https://api.bananaai.ir/api/v1`
- Authentication: server-side `Authorization: Bearer <BANANA_API_KEY>`
- T2V create: `POST /videos/generations`
- V2V create: `POST /videos/image-to-video`
- Task lookup: `GET /tasks/:id`
- Task id is `id`; task status is pending / processing / completed / failed.
- Poll no faster than every 3–5 seconds. API key rate limit is 60 requests/minute.
- The provider supports `Idempotency-Key` on both video create endpoints.
- V2V uses `reference_video_urls`. The current LOKAL V2V upload flow accepts one source clip and initially uses `seedance-2-5`.
- In Seedance 2.5 video-edit mode, output duration is derived from the source clip. Do not send a fixed `duration`; send `reference_video_duration_seconds` for billing and `aspect_ratio: adaptive`.

Official docs:
- https://api.bananaai.ir/docs/videos/generations
- https://api.bananaai.ir/docs/videos/image-to-video
- https://api.bananaai.ir/docs/pricing
- https://api.bananaai.ir/docs/authentication

## Initial model choices

| LOKAL tool | Initial model | Supported duration | Initial resolution |
| --- | --- | --- | --- |
| T2V | `seedance-2-mini` | 4–15 seconds | 480p |
| V2V | `seedance-2-5` | Source-derived, 4–30 seconds | 480p |
| I2V / Wan 2.2 | Alpha AI | Existing Alpha limits | Existing Alpha setting |

The T2V API is not restricted to five seconds. The selected Seedance 2.0 Mini model accepts 4–15 seconds; other documented T2V models have their own duration windows, up to 30 seconds. The adapter keeps per-model duration rules rather than applying one generic five-second value.

For V2V, Seedance 2.5 video-edit mode matches the output duration to the source clip. At 480p, the provider documents 20.8 credits/second multiplied by (source duration + output duration). Since one Banana credit is 1,000 toman, a 10-second source clip with a matching 10-second output is approximately 416,000 toman of provider cost. This is a provider-cost estimate, not the LOKAL retail price.

## LOKAL AI tool mapping

| App tool | Provider | Status |
| --- | --- | --- |
| WAN 2.2 / I2V | Alpha AI | Existing path; keep unchanged |
| T2V | Banana AI `/videos/generations` | Server adapter contract added; authenticated app job flow pending |
| V2V | Banana AI `/videos/image-to-video` + `reference_video_urls` | Server adapter contract added; private input upload and app job flow pending |

## Security and rollout gates

- `BANANA_API_KEY` is read only by server-side code. Never expose it to browser code, HTML, logs, or API responses.
- Provider URLs must not be sent directly to the browser as durable playback links. A worker must validate and copy the finished MP4 into the existing private `lokal-chat-media` bucket, then the authenticated API can mint a short-lived signed URL.
- V2V input must be uploaded to private storage first and passed to Banana using a short-lived signed URL. The URL must be HTTPS, time-limited, and ownership-checked.
- The provider's `credits_reserved` is the provider's cost basis, not the LOKAL retail price. The LOKAL price/markup and wallet-credit conversion must be decided and implemented server-side before enabling requests.
- A separate job table and service-role-only RPC/worker lifecycle are required. Do not reuse the Alpha-specific `armex_video_generations` schema or RPCs: those are bound to one image attachment and `video-wan22`.
- Do not enable the provider or apply a database migration to Production until the user explicitly approves secret setup, pricing, and deployment.
- No live generation, provider credit use, Production database change, secret change, Worker restart, or deployment is part of this adapter-only phase.

## Current implementation slice

`supabase/functions/armex-api/banana-video-provider.ts` implements server-only request validation, per-model duration allowlists, idempotent provider submission, task response validation, and task lookup. It deliberately does not yet expose a public action or submit jobs until the separate Banana job lifecycle, private input upload, output transfer, and wallet reconciliation are in place.
