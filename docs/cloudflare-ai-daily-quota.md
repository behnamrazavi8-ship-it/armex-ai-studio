# LOKAL AI — Cloudflare Workers AI daily quota

## Scope

This quota protects the Cloudflare Workers AI **10,000 Neurons/day** free allocation. It measures Workers AI Neurons only, not Cloudflare Worker runtime request counts. The Cloudflare analytics aggregate is account-wide, so any other inference sent through Workers AI on the same Cloudflare account is included automatically; OpenRouter, Zharf, and other non-Cloudflare providers are not.

Confirmed active Workers AI routes covered by this change:

- Initial image generation prompt compiler: `@cf/zai-org/glm-4.7-flash` in `armex-api/index.ts`.
- Initial image generation: `@cf/black-forest-labs/flux-1-schnell` in the new `image-generation-worker` Edge Function.
- Image Editor prompt compiler: `@cf/zai-org/glm-4.7-flash` in `armex-api/image-edit-api.ts`.
- Image Editor rendering: `@cf/black-forest-labs/flux-2-klein-4b` in `image-edit-worker`.
- Prompt Workshop analysis and synthesis: two independent `@cf/zai-org/glm-4.7-flash` calls in `prompt-understanding-glm`.

New FLUX.1 Schnell image-generation requests debit **0 toman** from the user wallet. Both its GLM prompt compilation and FLUX inference reserve and settle Neurons against the same account-wide daily quota. The queue is dispatched to Supabase Edge Functions; it no longer depends on the stopped Weblines worker. Historical image jobs and their original wallet transactions are not rewritten. Smart Chat's OpenRouter model and Zharf provider routes are excluded because they do not call Workers AI.

## Accounting design

- UTC calendar-day buckets reset automatically at 00:00 UTC by date key; no manual reset job is required.
- New inference is blocked if the account-wide analytics snapshot has never succeeded for the current UTC day or is more than 30 minutes old. This fail-closed rule prevents stale analytics from silently authorizing additional free-tier usage.
- Published model rates are used for preflight reservations: GLM-4.7-Flash is 5,500 Neurons per million input tokens and 36,400 per million output tokens; FLUX.1 Schnell is 4.8 Neurons per 512×512 tile plus 9.6 Neurons per inference step; FLUX.2 Klein 4B is priced per 512×512 tile (approximately 5.37 input Neurons and 26.05 output Neurons). Token and image estimates use a 25% headroom. The fixed 1K square FLUX.1 Schnell request reserves 72 Neurons for four steps; actual provider metadata or the conservative reservation settles the call.
- Every in-scope model invocation reserves neurons atomically before calling Cloudflare.
- On completion, published model token rates or provider neuron metadata settle the reservation. If a provider call errors or usage metadata is absent, the full conservative reservation is retained; failed requests are not assumed to be free.
- Cloudflare GraphQL `aiInferenceAdaptiveGroups` is the best available account-wide usage source for this automation. It is an adaptive analytics dataset, not a billing ledger; Cloudflare documents sampling and supports 95% confidence intervals for sum metrics. The app stores the estimate, lower bound, upper bound, and sample size, and gates against the 95% upper bound. It also retains a 500-Neuron safety margin, reconciles every 15 minutes, and leaves Cloudflare's own inference quota enforcement as the final hard stop. Before the first sync, local settled calls are counted. Each sync queries only through a ten-minute-lagged UTC watermark to allow for Analytics ingestion delay. Locally settled calls strictly after that watermark are added until the next snapshot, avoiding both gaps and overlap double-counting. The 15-minute scheduler therefore normally keeps the coverage watermark within 25 minutes of wall clock; the 30-minute stale cutoff fails closed if a sync is missed.
- A 500-Neuron safety margin is held back from the official 10,000-Neuron daily allocation while analytics propagation and any out-of-app account usage may lag.
- The image edit product's existing per-user 5/day limit remains a separate product rule; the API now reports it separately from the shared Cloudflare daily quota.

## Required Supabase secrets

Set these in the **Production** project (Edge Function secrets):

- `CLOUDFLARE_ANALYTICS_API_TOKEN`: Cloudflare API token with Account Analytics Read permission.
- `CLOUDFLARE_USAGE_SYNC_SECRET`: a random secret of at least 32 characters.
- `CLOUDFLARE_QUOTA_INTERNAL_SECRET`: a separate random secret of at least 32 characters.

Set `CLOUDFLARE_QUOTA_INTERNAL_SECRET` with the exact same value in the **Staging Prompt Lab** `prompt-understanding-glm` function. It is used only for the server-to-server quota bridge into Production; Prompt Lab inference and its provider key remain in Staging.

Also add a Supabase Vault secret named `cloudflare_usage_sync_secret` with the same value as `CLOUDFLARE_USAGE_SYNC_SECRET`. If pg_cron, pg_net, and Vault are enabled, the migration schedules the sync every 15 minutes even before the secret is added; until the Vault secret is set, the scheduled calls safely receive 401 and do not update usage. Once the secret is added, the next scheduled run starts syncing without another migration.

Existing `CLOUDFLARE_ACCOUNT_ID`, inference API tokens, Production URL, and Production anon key remain as already configured. Never put any of these secrets in frontend code or commit them.

## Deployment and verification

1. Deploy the branch's new `cloudflare-ai-usage-sync` and `image-generation-worker` functions, plus updated Production `armex-api` / `image-edit-worker`, only after explicit Production approval. `image-generation-worker` uses `verify_jwt=false` only because it authenticates every request with its separate Vault-backed worker secret.
2. Deploy the updated `prompt-understanding-glm` to Staging only.
3. Apply the Cloudflare daily-quota and zero-wallet FLUX generation migrations to Production only after explicit approval. The latter creates the worker dispatch secret in Vault automatically.
4. Trigger one analytics sync and verify the returned UTC date and `analytics_neurons` against Cloudflare dashboard Workers AI usage.
5. Verify the quota endpoint reports official limit, safety limit, analytics usage, local usage, reservations, remaining neurons, sync timestamp, and UTC reset.
6. Test reserve/settle for GLM prompt compilation and FLUX.1 Schnell, duplicate request IDs, quota exhaustion, stale analytics, provider errors, missing usage metadata, private Storage completion, and day rollover. Verify that new FLUX jobs create no wallet debit or refund transaction. Do not test by generating paid Zharf jobs.

No Production deployment, migration, secret update, or service restart is performed by this branch change.
