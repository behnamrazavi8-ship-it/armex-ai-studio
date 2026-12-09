# Banana AI video provider integration

This is an additive provider integration for the dedicated T2V and V2V tools. It does not replace Alpha AI / Wan 2.2 I2V.

## Provider contract verified from official docs

- Base URL: `https://api.bananaai.ir/api/v1`
- Authentication: server-side `Authorization: Bearer <BANANA_API_KEY>`
- T2V create: `POST /videos/generations`
- V2V create: `POST /videos/image-to-video`
- Task lookup: `GET /tasks/:id`
- Task id is `id`; task status is pending / processing / completed / failed.
- Poll no faster than every 3–5 seconds. API key rate limit is 60 requests/minute.
- The provider supports `Idempotency-Key` on both video create endpoints. A reused key with a different body is rejected.
- V2V uses `reference_video_urls`. The current first supported V2V model in our adapter is `seedance-2-5`; the provider describes this as video-edit mode. Output duration and aspect ratio are derived from the source; send `reference_video_duration_seconds` and `aspect_ratio: adaptive`.

Official docs:
- https://api.bananaai.ir/docs/videos/generations
- https://api.bananaai.ir/docs/videos/image-to-video
- https://api.bananaai.ir/docs/authentication
- https://api.bananaai.ir/docs

## LOKAL AI tool mapping

| App tool | Provider | Status |
| --- | --- | --- |
| WAN 2.2 / I2V | Alpha AI | Existing path; keep unchanged |
| T2V | Banana AI `/videos/generations` | Adapter contract added; app/backend job flow pending |
| V2V | Banana AI `/videos/image-to-video` + `reference_video_urls` | Adapter contract added; upload/job flow pending |

## Security and rollout gates

- `BANANA_API_KEY` is read only by server-side code. Never expose it to browser code, HTML, logs, or API responses.
- Provider URLs must not be sent directly to the browser as durable playback links. A worker must validate and copy the finished MP4 into the existing private `lokal-chat-media` bucket, then the authenticated API can mint a short-lived signed URL.
- V2V input must be uploaded to private storage first and passed to Banana using a short-lived signed URL. The URL must be HTTPS, time-limited, and ownership-checked.
- The provider's `credits_reserved` is the provider's cost basis, not the LOKAL retail price. The LOKAL price/markup and wallet-credit conversion must be decided and implemented server-side before enabling requests.
- A separate job table and service-role-only RPC/worker lifecycle are required. Do not reuse the Alpha-specific `armex_video_generations` schema or RPCs: those are bound to one image attachment and `video-wan22`.
- Do not enable the provider or apply a database migration to Production until the user explicitly approves secret setup, pricing, and deployment.
- No live generation, provider credit use, Production database change, secret change, Worker restart, or deployment is part of this adapter-only commit.

## Current implementation slice

`supabase/functions/armex-api/banana-video-provider.ts` implements server-only request validation, model allowlists, idempotent provider submission, task response validation, and task lookup. It deliberately does not yet expose a public action or submit jobs until the separate Banana job lifecycle, private input upload, output transfer, and wallet reconciliation are in place.
