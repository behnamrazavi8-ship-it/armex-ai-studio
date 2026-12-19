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
