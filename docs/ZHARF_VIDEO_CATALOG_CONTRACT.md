# Zharf Video Catalog Contract

## Source of truth

All provider-specific video model metadata and quote rules live in
`supabase/functions/_shared/zharf-video-catalog.js`. Both Cloudflare Pages
(`/api/video-pricing`) and the Supabase `armex-api` Zharf quote/generation
paths import this exact module. Do not copy model IDs, pricing conversion,
duration bounds, or parameter parsing back into either runtime.

The shared contract owns:

- The supported-model allowlist and modality detection.
- The read-only catalog request, including `include_unavailable=true`.
- Availability checks. Only `available === true` models can be quoted or submitted;
  false and missing availability both fail closed.
- Price-expiry validation. Missing, invalid, or expired `prices_valid_until`
  blocks public tariffs, quotes, and paid generation.
- Decimal-safe ZHARF-to-toman conversion and the fixed 10,000 toman markup.
- The audited LongCat 5-second T2V price exception, kept in one place.
- Provider parameter validation, centralized duration contracts, V2V source
  duration bounds, and provider resolution payload mapping (including fixed-
  resolution models) used only when provider metadata requires a compatibility rule.

## Request lifecycle

1. The public tariff endpoint fetches and normalizes the current catalog. It
   publishes only available models and only final LOKAL prices.
2. The authenticated quote action resolves the selected model from that same
   catalog and uses the same pricing resolver.
3. The studio sends the exact final price displayed to the user as
   `accepted_price_toman`. Before any balance check or wallet reservation,
   generation re-fetches the catalog, validates the selected parameters,
   recalculates the price through the same resolver, and rejects the request if
   the accepted amount no longer matches. The UI clears the stale pending
   request and asks the user to review the refreshed price.
4. Existing wallet reservation, provider-balance preflight, idempotency,
   cancellation, output download, and actual-cost settlement safeguards remain
   in the backend. A catalog failure never triggers a guessed price or a
   provider POST.

## Adding or changing a model

1. Confirm the exact model ID, modality, availability, supported parameters,
   pricing units/tiers, and provider request payload from the current Zharf
   catalog/docs.
2. Add the ID once to `ALLOWED_VIDEO_MODELS` in the shared module.
3. Add a `MODEL_DURATION_BOUNDS` fallback only if Zharf does not provide
   duration bounds or pricing tiers. Treat it as a compatibility contract,
   not a substitute for provider metadata.
4. Add a fixture to `tests/zharf-video-catalog.test.mjs` covering availability,
   required parameters, price calculation, and expiry.
5. Confirm the existing provider contract tests and the CI type-check pass.
   A model must not be exposed in a public selector or made available for paid
   generation until those checks pass.

## Safety rules

- Do not use a stale catalog, infer missing prices, or fall back to another
  model automatically.
- Do not silently omit a parameter marked required by the provider schema.
- Do not change the LongCat price exception without reconciling it against the
  provider tariff and wallet ledger.
- Do not submit a paid generation as part of CI. Contract tests use deterministic
  fixtures and mocked fetch responses.
- Keep production deployment and database migrations separate from this
  preview-only implementation.
