# Alpha AI · Wan 2.2 integration

This branch contains the first implementation slice for image-to-video generation with Alpha AI's `video-wan22` model.

## Verified provider contract

- API base: `https://api.appalpha.ir/v1`
- Create: `POST /generations`
- Status: `GET /generations/{id}`
- Progress: `GET /generations/{id}/progress`
- Model: `video-wan22`
- Request fields: `model`, `image`, `prompt`, optional `cinematic`
- Provider price shown in Alpha docs: 5,000 toman per successful video.
- Provider input accepts a public URL, data URI, or base64; max file size 40 MB.
- Provider generation can take up to 25 minutes. Poll status every 3–5 seconds; progress is optional and may be null.
- Alpha's output URL is temporary. LOKAL AI copies the validated MP4 (up to the existing 50 MB private-bucket limit) to its own private Storage bucket immediately.

Official docs: https://api.appalpha.ir/docs

## Files in this implementation

- `supabase/functions/armex-api/alpha-video-api.ts`: authenticated create/status/history API.
- `supabase/functions/alpha-video-worker/index.ts`: one short worker tick per invocation; submits new jobs, polls existing jobs, validates and saves MP4 output.
- `supabase/functions/alpha-video-worker/pinned-http.ts`, `http-headers.mjs`, and `ip-safety.mjs`: pinned-IP HTTPS output transport, strict HTTP response framing, and public IPv4 range validation.
- `modules/video/video-studio.js`: browser upload, job submission, status tracking, and private video history.
- `docs/alpha-video/alpha-video-schema-draft.sql`: schema/RPC draft. It is intentionally not a production migration.

## Required server configuration (not set by this code change)

1. `ALPHA_API_KEY`: Alpha provider key. Worker-only secret.
2. `ALPHA_VIDEO_WORKER_SECRET`: independent random secret checked by the worker.
3. `PAYMENT_IRR_PER_CREDIT`: the same positive rial-per-credit conversion used by the existing bank top-up flow. The video API calculates the fixed 10,000-toman retail price as `floor(10000 * 10 / PAYMENT_IRR_PER_CREDIT)`. The browser cannot supply or override the credit amount. If the official conversion is missing or invalid, video enqueue fails closed without reserving credits.
4. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: standard server-side Supabase environment values for the worker. Never expose either secret to the browser.
5. `ALPHA_OUTPUT_HOSTS`: comma-separated exact hostnames approved for Alpha's temporary output files (only after Alpha confirms the official CDN hostname). Wildcards, IP literals, and unlisted redirect hosts are rejected. This setting is mandatory; if it is missing or empty, the worker fails closed before claiming a job.

## Production schema reconciliation note (2026-12-01)

A read-only check of the Production project `ARMEX-CORE` confirmed:
- `public.armex_video_generations` exists.
- `armex_create_video_job`, `armex_claim_video_job`, `armex_video_submission_result`, `armex_video_submission_unknown`, `armex_video_update_progress`, `armex_finish_video_job`, and `armex_fail_video_job` exist.
- The seven functions are SECURITY DEFINER and their ACLs grant execution to `service_role` and the database owner only.
- Supabase migration history contains two entries named `alpha_video_jobs`, versions `20261125150647` and `20261125150739`.

The original reviewed SQL (`20261124054554`) has now been recovered from the historical `feat/alpha-video-provider` branch and preserved as a test-only fixture at `tests/fixtures/alpha-video-schema-reference.sql`; it is not installed as a deployable migration. Current Production definitions for the seven video RPCs and the live table shape were compared with this reference and align on the relevant schema/function contracts. However, Supabase migration history stores only the two version/name rows, not their SQL bodies, so the exact SQL associated with Production versions `20261125150647` and `20261125150739` still cannot be individually reconstructed or mapped. No Production database changes were made.

## Database status and migration safety

Production already contains the Alpha video table and RPC functions (read-only verification is recorded above). Do not apply the recovered reference fixture or add another schema migration to Production yet: although the current live objects align with the recovered reference, the two historical migration rows cannot be individually mapped to their exact SQL. Before any future schema deployment, retain a read-only schema/function diff and create a source-controlled migration plan that adds only verified missing objects. Production changes still require explicit approval.

The draft adds `public.armex_video_generations` with RLS enabled and service-role-only table access, API-enforced owner scoping, and a unique per-user request ID. It uses the existing private `lokal-chat-media` bucket (50 MB limit) and does not create or modify buckets. Job creation serializes duplicate `(user_id, request_id)` submissions with a transaction-scoped advisory lock, verifies that the ready image attachment belongs to the exact selected conversation, and checks conversation ownership. It performs the wallet debit before inserting the user message and job. Because all operations run in one PostgreSQL transaction, a later insert failure rolls back the debit as well; insufficient balance leaves no new message or conversation-side mutation. Worker leases, safe terminal refunds, and chat-message/attachment persistence are included.

## Worker scheduling required before live processing

No scheduler is configured by this code change. Invoke the deployed Edge Function `alpha-video-worker` from a trusted external scheduler about every 5 seconds:

- URL: `https://<project-ref>.supabase.co/functions/v1/alpha-video-worker`
- Method: POST
- `apikey`: Supabase service-role key
- `Authorization`: `Bearer <service-role-key>` (for the Supabase Edge gateway)
- `x-worker-secret`: same value as `ALPHA_VIDEO_WORKER_SECRET`
- JSON body: `{}`

Keep all keys in the scheduler's secret store. Do not use a browser or public client to invoke the worker.

Each invocation claims at most one due job and exits quickly. Repeated invocations resume the provider job after the user closes the app. The function does not keep a single request alive for the 25-minute provider generation.

## Billing and failure safety

- LOKAL AI retail price is fixed at 10,000 toman per video. Credits are calculated server-side from the existing `PAYMENT_IRR_PER_CREDIT` bank top-up conversion (toman is converted to rial first); the browser cannot set the debit amount. Missing/invalid conversion fails closed before reservation.
- Job creation and LOKAL wallet debit occur in one database transaction through `armex_create_video_job`; duplicate user/request pairs are serialized before the idempotency check, and image/conversation ownership is enforced inside the database function.
- A definite provider rejection or invalid output marks the job failed and refunds the reserved LOKAL credits through an idempotent ledger key.
- A timeout or ambiguous response to Alpha's POST is marked `submission_unknown`. The worker does not submit again because the provider docs do not establish an idempotency-key contract. Reconcile against Alpha's request list before any manual retry.
- A successful provider output is downloaded, checked for MP4 signature and size, stored privately, and attached to an assistant message in the related conversation. Failed HTTP responses and rejected content types cancel their socket streams immediately.
- The provider's temporary output URL is never returned to the browser; the API issues a short-lived signed URL from LOKAL Storage. Output downloads require an exact `ALPHA_OUTPUT_HOSTS` hostname allowlist and revalidate every redirect against the same list. The dedicated `pinned-http.ts` transport resolves A records only, rejects missing or non-public IPv4 answers, never opens an IPv6 connection, and opens TCP directly to one validated IPv4 literal, verifies the connected peer IP, then performs TLS using the original hostname for SNI and certificate hostname verification. It sends a minimal HTTPS GET with `Accept-Encoding: identity`, rejects unsupported transfer/content encodings, and streams a bounded response body. Redirects are handled manually and each new host goes through the same allowlist and pinned-connection process. Do not populate `ALPHA_OUTPUT_HOSTS` from a job response or user input. The transport intentionally fails closed for chunked responses; those require a separately reviewed decoder before support is enabled. The dedicated header parser rejects interim/invalid status lines, folded or malformed headers, duplicate framing headers, invalid Content-Length values, transfer encoding, and compressed responses. The video pipeline accepts only a complete HTTP 200 response with an explicit MP4 or generic binary content type (not partial 206 responses or missing content types). The public IPv4 filter includes special-use, private, link-local, documentation, benchmarking, multicast, and reserved ranges; malformed/non-canonical IPv4 strings are rejected.

## Output download retry and recovery

After Alpha reports a generation as ready, output transfer failures are handled separately from provider submission:

- Only clearly transient download/transport failures are retried: temporary DNS resolution failures, TCP connect/read/write failures, incomplete response/body reads, and HTTP 408, 425, 429, or 5xx responses.
- There are at most three download attempts in total. After the first and second transient failures, the job is released for another worker tick after 5 and 15 seconds respectively.
- The retry counter is stored on the job row and updated atomically by `armex_retry_video_download`. The third transient failure marks the job failed and refunds the reserved LOKAL credits using the same idempotent refund key as other terminal failures.
- Security and content-validation failures are terminal and are never retried: unapproved hosts/redirects, private or special-use IPs, TLS certificate/SNI failures, malformed HTTP framing, unsupported encodings, invalid content type, oversized output, or an invalid MP4 signature.
- This retry policy applies only to downloading an already completed Alpha output. It never retries `POST /generations`; an ambiguous provider submission remains `submission_unknown` to avoid a duplicate paid generation.

The schema/RPC additions are included only in `alpha-video-schema-draft.sql`. Production already has a separately applied Alpha schema whose exact migration source is still being reconciled. Do not apply this draft or assume Production has the new retry column/function until that reconciliation is complete.

## Runtime verification preparation (not yet executed)

Static/contract checks for the new retry policy are in `tests/alpha-video-contract.test.mjs`. Run them with:

```sh
node --test tests/alpha-video-contract.test.mjs
deno check supabase/functions/alpha-video-worker/index.ts
```

These checks do not prove that Supabase Edge Runtime supports the raw `Deno.resolveDns` → pinned `Deno.connect` → `Deno.startTls` transport in the deployed runtime. Before enabling the worker, run a separate integration smoke test in a dedicated isolated Supabase project (not the existing Prompt Lab staging project and not Production). The smoke test must use a controlled HTTPS test host with an exact allowlist entry and verify DNS resolution, pinned peer-IP matching, TLS SNI/certificate validation, HTTP header parsing, bounded body streaming, timeout cleanup, and redirect rejection. Record the deployed Edge Runtime version and results. Do not use Alpha credentials or issue a paid Alpha request for this transport-only test.

No isolated video test project is currently provisioned, so this runtime integration test is a release gate, not a claimed pass.

## Scheduler preparation (not configured)

The worker still requires a trusted scheduler to invoke it about every five seconds. The scheduler must keep the Supabase service-role key and `ALPHA_VIDEO_WORKER_SECRET` in its server-side secret store and send the documented POST request. No scheduler, secret, deployment, or worker activation is created by this branch change. Configure it only after an isolated project is approved and the runtime smoke test passes.

## Not performed

No Production migration, Edge Function deployment, secret creation, scheduler setup, Worker activation, payment, Alpha request, credit consumption, PR creation, or merge was performed by this implementation.


## Public output-host discovery (2026-11-24)

The currently published Alpha API documentation identifies the output field as `output.url` and shows an example URL as `https://…/static/images/<id>.png`. The hostname is redacted in the public example, and that example is for an image output (not a Wan 2.2 video). The Wan 2.2 section documents the request and progress flow but does not publish a video output URL hostname or a video-specific URL example. Searches of the public docs for a video path or CDN hostname did not reveal one.

Therefore, neither `api.appalpha.ir` nor any guessed storage/CDN hostname is approved for `ALPHA_OUTPUT_HOSTS`. Keep the allowlist unset and the worker fail-closed until an exact hostname is exposed through trustworthy provider documentation or observed from an explicitly approved real generation. Do not probe guessed hosts or issue a paid generation merely to discover the hostname.

## Output-fetch SSRF hardening status

The branch now includes a pinned-IP HTTPS transport rather than standard `fetch()` for Alpha output files. It uses only A records and connects to a validated IPv4 literal; AAAA records are neither needed nor used, checks the peer address, and retains TLS SNI/certificate verification against the allowlisted hostname. Chunked transfer encoding is intentionally rejected pending a dedicated decoder. This closes the DNS re-resolution gap for the output socket, but it is not yet a live-provider validation: the exact official CDN hostnames still need to be configured from trusted documentation/observed provider metadata, and the raw HTTP transport must pass runtime integration tests before activation. Do not deploy or enable it until those checks and separate approval are complete.

## Provider support clarification (2026-12-06)

The user asked Alpha support to identify the exact hostname used by the video `output.url`, whether redirects to a CDN occur, and whether the hostname is fixed or subject to change. Support replied that the link uses "the site's own domain" and must be downloaded and stored promptly because it is temporary. When asked to confirm whether this means exactly `api.appalpha.ir` and to identify any subdomain/CDN or redirect hosts, support replied only that the question had already been answered.

This does **not** identify a verifiable output hostname or redirect allowlist. Do not infer that the output host is `api.appalpha.ir` from the API base URL. Do not add any host to `ALPHA_OUTPUT_HOSTS`, probe guessed hosts, or trigger a paid generation to discover it. Keep the output-host allowlist unset and the worker fail-closed until a hostname is established by authoritative provider documentation or an explicitly approved real generation. The rest of the integration can be tested independently in an isolated environment.


## Disposable PostgreSQL integration test

A no-secret, isolated PostgreSQL 16 service now runs in GitHub Actions for the retry migration. It bootstraps minimal dependency tables and credit RPC stubs, applies the recovered Alpha schema reference as a **test fixture only**, applies `20261206120000_alpha_video_download_retry.sql`, then verifies the three-attempt state machine, terminal failure, idempotent refund key, stale-worker rejection, attempt cap, and service-role-only grants. The database is ephemeral and is discarded with the workflow job; it does not connect to either Supabase project and does not issue Alpha requests or consume credits.

This test validates PostgreSQL DDL/PLpgSQL behavior against the recovered reference shape. It does not prove that the two historical Production migration bodies were identical to the fixture, nor does it replace the separate Supabase Edge Runtime/pinned-HTTPS smoke test described above.


## Output download progress

Production migration `20261206230211_lokal_video_download_progress` adds `download_stage` and `download_progress_percent` to `armex_video_generations` and a service-role-only `armex_video_update_download_progress` RPC. The worker reports percentages only when the provider supplies a content length and bytes have actually arrived; otherwise the UI displays an indeterminate transfer state. The storage stage is shown separately from provider generation progress. No percentages are fabricated.


## Production activation gate

Production `armex-api` rejects `create_alpha_video` before the credit-reservation RPC unless `ALPHA_VIDEO_WORKER_ENABLED=true` and `ALPHA_API_KEY`, `ALPHA_VIDEO_WORKER_SECRET`, and `ALPHA_OUTPUT_HOSTS` are all configured. The worker itself returns 204 without claiming jobs unless the same enable switch is true. Set the switch only after the Production cron job has been created and its authenticated no-job call has returned 204. This prevents a user-facing request from reserving credits while the scheduler is inactive.
