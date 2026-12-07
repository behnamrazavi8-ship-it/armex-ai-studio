# LOKAL AI Assistant — Phase 1

## Scope

This draft adds a dedicated assistant workspace without replacing Smart Chat, Prompt Lab, or existing support/payment flows.

- Customer mode answers product, navigation, wallet, pricing, and basic troubleshooting questions.
- Admin mode is available only to accounts whose server-managed Supabase `app_metadata.lokal_payment_admin` flag is `true`.
- Both modes use the existing server-side OpenRouter connection and default model `openai/gpt-4o-mini`.
- The browser never receives the OpenRouter key.
- Conversations and message text remain in browser memory only; no support transcripts, chat messages, or conversation records are persisted.
- Token counts and provider-reported cost metadata are recorded in the existing `armex_usage` ledger with a null conversation ID. No new table or migration is required.
- The server enforces a rolling limit of 20 assistant requests per authenticated user per hour. Failed attempts count toward the cap.
- The endpoint does not read user payment records, logs, repository content, secrets, or production runtime state.

## Safety boundaries

- Admin mode is a technical reasoning assistant, not a privileged operations console.
- It must not claim to have inspected live logs, database state, GitHub, or deployments.
- It must not perform writes or trigger deployments.
- Payment decisions remain with a human administrator.
- The model name is displayed as the actual OpenRouter-routed OpenAI model ID. Do not label this integration “ChatGPT” or imply a ChatGPT subscription/API connection; this is an OpenRouter API request to an OpenAI model.
- Provider cost is borne by LOKAL AI even though no wallet credit is deducted from the end user. If OpenRouter does not return cost metadata, `actual_cost_usd` remains null.

## Integration and release plan

1. Keep this work on a branch created from the current `main`.
2. Run the existing CI and review the Draft PR before considering merge.
3. Do not deploy the Edge Function or frontend from this draft.
4. Any future database schema or secret change requires its own review and explicit approval.
