# LOKAL AI Assistant — Phase 1

## Scope

This draft adds a dedicated assistant workspace without replacing Smart Chat, Prompt Lab, or existing support/payment flows.

- Customer mode answers product, navigation, wallet, pricing, and basic troubleshooting questions.
- Admin mode is available only to accounts whose server-managed Supabase `app_metadata.lokal_payment_admin` flag is `true`.
- Both modes use the existing server-side OpenRouter connection and default model `openai/gpt-4o-mini`.
- The browser never receives the OpenRouter key.
- Conversations are kept only in the current browser session. Phase 1 creates no tables, migrations, storage objects, or persistent support transcripts.
- The endpoint does not read user records, payment records, logs, repository content, secrets, or production runtime state.

## Safety boundaries

- Admin mode is a technical reasoning assistant, not a privileged operations console.
- It must not claim to have inspected live logs, database state, GitHub, or deployments.
- It must not perform writes or trigger deployments.
- Payment decisions remain with a human administrator.
- The model name is displayed as the actual OpenRouter-routed OpenAI model ID. Do not label this integration “ChatGPT” or imply a ChatGPT subscription/API connection; this is an OpenRouter API request to an OpenAI model.

## Integration and release plan

1. Keep this work on a branch created from the current `main`.
2. Run the existing CI and review the Draft PR before considering merge.
3. Do not deploy the Edge Function or frontend from this draft.
4. Before release, decide separately whether to add controlled read-only diagnostics (allowlisted health checks only) and whether support conversations should be persisted.
5. Any future database or secret change requires its own review and explicit approval.
