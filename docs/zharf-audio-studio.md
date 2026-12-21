# LOKAL AI Sound Studio · Zharf integration

## Scope in this PR
- Four authenticated tasks: TTS, STT, music generation, and sound effects.
- Zharf API key is read only from the Edge Function environment; it is never accepted from the browser.
- Live model metadata is re-read on the server before quoting and submitting a paid request.
- Final quote = provider catalogue cost in toman + 10,000 toman per request.
- A per-user request UUID makes reservation idempotent.
- Audio job records and output objects are private. The storage bucket is `lokal-zharf-audio`; paths are scoped under the authenticated user ID.
- The UI displays only model-supported voice, language, duration, format, speed, and volume controls. Persian support and voice gender/accent labels are shown only when the catalogue supplies those fields.
- TTS and STT are synchronous provider calls. Music/effects create an asynchronous provider job and poll for a result.
- If STT does not return billable audio duration, the transcript is retained in `billing_review` and the reservation is not silently finalized.
- Ambiguous submissions retain the reservation and block another paid request for that user until explicit reconciliation.

## Provider routes
- TTS submit: `POST /v1/audio/speech`
- STT submit: `POST /v1/audio/transcriptions`
- Music/effects submit: `POST /v1/music/generations`

The adapter follows Zharf's documented asynchronous music-job contract:
- Submit with `POST /v1/music/generations`. Send only documented fields: `model`, `prompt`, `duration_seconds`, `lyrics_prompt`, `force_instrumental`, `voice`, and `seed`, and only when supported by the selected model's live `params`.
- A queued submission returns HTTP 202 and a job `id`; poll `GET /v1/music/generations/{id}` until `succeeded`, `failed`, `canceled`, or `expired`.
- A completed job exposes `results[].url` and `usage.cost_zharf`. Fetch the artifact with the same server-side key; provider files are retained for about three hours.
- Artifact downloads remain restricted to `https://platform.zharf.ai` and the `/v1/` path.

## Billing and recovery
- Reserve the quoted provider amount plus the fixed 10,000 toman margin before calling Zharf.
- On a confirmed provider rejection or local pre-submit validation failure, refund the reservation.
- On ambiguous provider submission, do not retry automatically and do not refund until the provider outcome is reconciled.
- On completion, settle the provider cost plus the stored margin. If the wallet cannot cover an actual-cost adjustment, preserve the result and set `billing_review`.
- On provider failure, refund using a stable idempotency key.
- Video billing RPCs and video tables are not reused or modified.

## Activation checklist
1. Apply `20261213100000_lokal_zharf_audio_studio.sql` to the intended Supabase project.
2. Deploy the updated `armex-api` containing `zharf-audio-api.ts`.
3. Confirm the existing server-side `ZHARF_API_KEY` is configured; do not expose or paste it into the browser.
4. Open Sound Studio and confirm `zharf_audio_health` reports the private table, bucket, and provider key ready.
5. Confirm the current Zharf music status/artifact response contract.
6. Only with explicit paid-test approval, test one request per task and verify MP3/WAV, transcript, provider cost, 10,000 toman margin, reservation, refund, and private storage.

## Current release boundary
- This PR contains code and a draft migration only.
- Production `armex-api` and Production database have not been changed by this audio work.
- No paid Zharf generation has been submitted.
- The current Production audio health check is intentionally absent until the Edge Function update is deployed, so the UI keeps Generate disabled.


## Adapter verification status

The authenticated health action currently checks that the server-side Zharf key is configured, the audio jobs table exists, and the output bucket is private. It does not yet verify the key against Zharf. A non-billable GET /v1/models credential probe is a remaining hardening step; no generation is created and no credits are debited by the current health action.

The adapter routes standard TTS through POST /v1/audio/speech, STT through POST /v1/audio/transcriptions, and music/effects through the asynchronous POST /v1/music/generations workflow. STT jobs without provider-reported usage are held for billing review rather than silently guessing a final charge. Music/effect job status and artifact response shape still require a non-production validation using an authorized Zharf key. CI must never run paid generations. Production migration and Edge Function deployment are excluded from this review build.
