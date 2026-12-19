# LOKAL AI Model Platform Contract

## Purpose

The shared model platform is modality-neutral. Video is the first migrated family, not the platform boundary. Image generation, image editing, audio (TTS, STT, music, sound effects), and video (T2V, I2V, V2V) must use the same platform-level contracts while retaining modality-specific provider adapters.

## Platform layers

1. **Canonical model identity and catalog**
   - Stable internal model ID, provider ID, provider, modality, task, display metadata, availability, deprecation state, and catalog provenance.
   - Catalog ingestion must preserve provider fields needed by adapters; unknown or malformed availability is not treated as available.
   - Public UI and server-side submission must resolve the same canonical model record.
2. **Capabilities and input schema**
   - Each model declares supported task, input/output modalities, required and optional inputs, parameter types, allowed values, numeric bounds, defaults, and output constraints.
   - Validation is capability-driven. Do not infer a model's capabilities solely from its display name.
3. **Provider adapters**
   - Provider-specific request/response mapping, authentication boundary, upload rules, polling, download, cancellation, and error normalization stay in adapters.
   - The shared platform must not flatten away differences between image, edit, audio, and video workflows.
4. **Pricing and quote**
   - A quote is computed from the canonical model, validated parameters, provider tariff snapshot, currency conversion rules, and the applicable product margin.
   - Margin is policy/configuration by product or model family; do not assume video, image, edit, and audio share one fixed margin.
   - Decimal arithmetic and rounding are centralized. UI quote and backend reservation use the same calculation contract.
   - Quote response includes a stable quote/version fingerprint and validity metadata. Submission revalidates it; changed or unverifiable prices stop before wallet reservation or provider submission and require renewed user acceptance.
5. **Wallet and job lifecycle**
   - Shared orchestration owns quote acceptance, idempotency, reservation, settlement, refund, and audit metadata.
   - Modality adapters own provider-specific job submission and lifecycle details.
   - Preserve existing product policies: free image quotas, paid image/edit tariffs, audio task billing units, video duration/resolution rules, and historical jobs' stored pricing terms.
6. **Safety and failure behavior**
   - Fail closed for unavailable models, invalid inputs, stale/unverifiable tariffs, and mismatched accepted quotes.
   - Never silently top up a reservation. Handle provider maximum-cost checks, ambiguous submissions, cancellation, retries, expired output links, and refunds explicitly.
   - Provider secrets and raw provider error payloads never reach public clients.

## Modality families and adapter responsibilities

| Family | Tasks | Adapter-specific concerns |
|---|---|---|
| Image generation | text-to-image, reference/image-conditioned generation | aspect ratio, size/resolution, quality, count, reference image upload, per-image pricing |
| Image editing | image-to-image, multi-reference edit, inpainting/edit instructions | input count/size, upload and storage, output count, free daily quota, edit-specific pricing |
| Audio | TTS, STT, music, sound effects | text/audio input, voice/language, duration, audio format, seconds/characters/task units |
| Video | T2V, I2V, V2V | duration, resolution, aspect ratio, source media, audio options, long-running jobs and download expiry |


## Conversational and prompt intelligence

Chat and prompt-related models are first-class platform workloads, not unmetered utilities or a separate accounting exception.

| Family | Tasks | Usage and provider-cost dimensions |
|---|---|---|
| Smart Chat / reasoning | chat completion, analysis, structured response, tool-assisted reasoning where enabled | provider/model, input tokens, output tokens, cached tokens when reported, request ID, latency, provider-reported cost or tariff-derived cost |
| Prompt intelligence | prompt generation, rewriting, enhancement, expansion, translation, prompt analysis | provider/model, input and output tokens, task type, request ID, provider-reported cost or tariff-derived cost |

### Internal cost metering versus customer billing

- Customer price and LOKAL AI's provider cost are separate dimensions. A task may be free to the customer while still incurring a real provider charge.
- Smart Chat and prompt-intelligence requests that are currently free must not debit the user's wallet or create a customer charge unless a separately approved product policy changes that behavior.
- Every provider-backed request must nevertheless create an internal usage/cost record, including free customer-facing requests. At minimum record user/account scope, feature/task, canonical model and provider, provider request ID when available, input/output token counts, cached-token counts when available, usage units, currency, cost amount, cost source (provider-reported, tariff-calculated, or estimated), timestamp, and outcome.
- Prefer provider-reported usage and cost. If the provider reports token usage but not cost, calculate internal cost from a versioned tariff snapshot. If usage or tariff is unavailable, mark the cost as estimated or unknown; never silently record zero as if the request were free to operate.
- Preserve both raw usage quantities and normalized internal cost so tariffs can be revised without losing the original evidence. Store tariff/version provenance used for each calculation.
- Usage metering must be idempotent by provider request ID (or a stable internal request ID when no provider ID exists), and retries must not double-count cost.
- Internal cost attribution must be available for reporting by model, provider, feature, user cohort, and time period. This enables visibility into the real operating cost of free features and supports future pricing decisions without changing today's free-user policy.
- Provider errors, interrupted requests, retries, and partial responses must have explicit usage/cost treatment based on provider evidence; do not assume every failed request costs zero.
- Do not expose provider secrets or sensitive internal billing metadata to public clients. User-facing usage disclosure and internal cost accounting are separate concerns.

## Expanded platform families

The platform family inventory therefore includes:
- Image generation
- Image editing
- Audio generation and processing (TTS, STT, music, sound effects)
- Video generation and editing (T2V, I2V, V2V)
- Smart Chat and model-backed analysis
- Prompt generation, rewriting, enhancement, and analysis

All families share canonical identity, provider attribution, usage evidence, internal cost accounting, and auditability. Customer billing remains an explicit product policy per feature and is not inferred from whether a provider call has a cost.

## Provider strategy and final-product policy

### Primary provider baseline
- The final product's paid model supply is based on the commercial catalogs and APIs of Zharf and Alpha. This applies across image generation, image editing, audio, video, Smart Chat, and prompt intelligence wherever the required capability is offered by either provider.
- Provider choice is explicit in the canonical model record and server-side adapter. UI labels or model display names must not be used to infer provider identity.
- Do not silently route a request to a Cloudflare Workers AI free/default model when a Zharf or Alpha model is unavailable, rate-limited, or out of quota. Fail with a clear recoverable message or offer another supported Zharf/Alpha model.
- Provider-specific adapters remain independent. A model being token-priced by Zharf does not imply customer token billing.

### Free customer access for chat and prompt intelligence
- Smart Chat and prompt-generation/intelligence features backed by token-metered Zharf models remain free to the customer for the current product policy.
- These requests must not debit wallet credits, reserve customer funds, or create customer-facing charges.
- LOKAL AI must record provider-side input/output/cached tokens where available, provider-reported cost, and tariff-derived cost when provider cost is not returned. Missing usage or cost must be represented as unknown/estimated, not zero.
- Internal cost metering must be separate from customer wallet and customer billing ledgers. It must be idempotent and attributable by user, feature, model, provider, and request.

### Retirement of Cloudflare free/default model dependencies
- Cloudflare Workers AI free/default models with daily quotas are transitional dependencies, not the final provider baseline.
- Retire these model routes only after each affected feature has a verified Zharf or Alpha replacement, parity tests, and a working Preview path. Then disable the old Cloudflare model selection/default and remove automatic fallback to it.
- Do not disable Cloudflare model routes globally before the replacement is verified; this could break active features. The retirement must be tracked feature-by-feature with an explicit inventory and completion tests.
- This policy concerns model inference dependencies and daily-quota behavior; it does not prohibit use of Cloudflare Pages, Workers, storage, or other infrastructure where still needed.

## Migration plan

1. Keep the existing video catalog contract working; do not regress or replace it with a generic lowest-common-denominator schema.
2. Extract genuinely modality-neutral primitives (decimal money arithmetic, availability/freshness checks, quote fingerprinting, accepted-quote validation, and common catalog record helpers) into `supabase/functions/_shared/`.
3. Add a canonical model-platform contract and provider adapters. Video remains the first adapter and is migrated without changing its external behavior.
4. Migrate audio catalog and audio backend to shared catalog/quote primitives while retaining task-specific tariff units and the current audio markup policy.
5. Migrate image generation and image editing separately. Preserve their different pricing, free quota, multi-reference, and storage semantics; do not merge generation and editing into one generic task.
6. Add contract tests per modality and cross-modality tests proving the same model identity, availability, accepted quote, rounding, and wallet invariants are enforced.
7. Only after parity tests pass, remove duplicated legacy calculations. Keep changes on the existing feature branch and preview/Draft PR until explicitly approved for release.

## Required invariants

- One canonical model identity is used by UI quote, backend validation, provider submission, and persisted job metadata.
- No UI-only hardcoded model list or tariff may authorize a paid request.
- No provider request is sent before input validation, fresh quote verification, accepted-price comparison, and wallet preflight/reservation in the established safe order.
- A quote change must be visible and explicitly accepted again.
- Model-specific parameters remain schema-driven; unsupported parameters are omitted or rejected according to the provider contract, never guessed.
- All existing product-specific free quotas, margins, and historical settlement rules remain intact unless separately approved.
- No Production deployment, migration, secret change, or paid generation is implied by this architecture work.


## Current branch migration checkpoint — Cloudflare free inference retirement

The following changes are prepared on the existing feature branch only; they are not merged or deployed:

- Smart Chat exposes only the two Zharf models (Gemma 4 E2B and DeepSeek V4.1 Flash). The legacy GPT-4o-mini chat choice and OpenRouter chat dispatch are removed. Smart Chat remains free to the customer.
- The separate support assistant now uses Zharf Gemma rather than GPT-4o-mini.
- Image generation exposes the paid Zharf catalog only. New FLUX.1 Schnell Cloudflare requests are rejected after idempotent recovery checks, while already-created legacy jobs remain recoverable.
- Image editing exposes the paid Zharf models only. New FLUX.2 Klein Cloudflare edit submissions are rejected after existing-job recovery checks; legacy workers/status paths remain for jobs already in progress.
- Smart Chat image edits use Zharf Muse Image, obtain a live provider quote, and require explicit user confirmation before creating the paid job.
- Prompt Lab uses GPT-6.1 Terra through the dedicated Prompt Workshop endpoint. It remains free to the customer; provider cost is recorded internally and customer charge/profit are stored as zero. Reference-image prompting is temporarily disabled because the current commercial Terra route is text-only.
- The Cloudflare GLM Prompt Workshop endpoint and both legacy GPT-4o-mini Prompt Intelligence endpoints (Production and Staging) return a retired-provider response for new requests.

The Cloudflare image workers and quota accounting code are retained only to preserve the status/recovery lifecycle of jobs created before this change. They are not a fallback or a route for new user requests.

**Release gate:** this checkpoint has source-level regression coverage but has not passed live Preview parity testing. The Preview frontend currently uses the existing production API configuration for Chat/Image/Wallet; therefore the new Edge Function behavior cannot be validated end-to-end without either an explicitly approved Production deployment or a separately approved isolated API environment. No Production code, database, secrets, wallet, or provider settings have been changed by this branch work.

### Cost-metering release blocker identified during read-only schema inspection

- Production `armex_usage` currently stores token counts and `actual_cost_usd`, but has no currency-aware provider-cost amount/source columns.
- Chat persists token counts and a provider-reported USD cost only when the provider supplies one. Zharf's `cost_zharf` is logged with the provider request ID but is not yet persisted as a separate currency amount; it must never be written into `actual_cost_usd` as if it were USD.
- Zharf image/audio/video job tables and the Terra prompt usage ledger already store provider-side costs in their provider-native or normalized units.
- A follow-up migration is required to persist Zharf Chat/support cost amount, currency, source, and provider request ID idempotently. This migration has not been created or applied; Production remains read-only.
