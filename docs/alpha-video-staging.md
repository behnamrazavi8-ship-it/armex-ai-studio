# Alpha Video · isolated Staging worker

This branch is an isolated worker-runtime track based on the PR #53 head. It does not replace PR #53 and must not be merged into Production without a separate review and explicit approval.

## Staging deployment

- Supabase project: `LOKAL-AI-STAGING` (`pismnyrbbdrreugpxjcj`), region `eu-west-1`.
- Edge Function: `alpha-video-worker`, version 1, `verify_jwt = true`.
- Database migration: `alpha_video_worker_isolated`.
- Worker-only table: `public.alpha_video_worker_jobs`.
- Private bucket: `lokal-alpha-video-staging`, 50 MiB, accepts JPEG/PNG/WebP input and MP4 output.
- Worker RPCs use the `alpha_worker_*` prefix and grant execution only to `service_role`. The table has RLS enabled and no client-role grants.
- The worker uses its own table and bucket. It does not use the legacy RunPod table, the application wallet, or chat attachment tables.

## Legacy Staging video path

The deployed Staging `armex-api` v10 still contains the older RunPod video route. Its `armex_video_generations` table currently has zero rows and the legacy `lokal-ai-videos` bucket has zero objects, but the deployed API source still references both. They are intentionally preserved for now rather than dropped underneath an active Edge Function. The Alpha worker does not read or write either legacy resource.

A later, separately reviewed Staging API replacement can retire the RunPod route and then remove its empty table and bucket. Do not drop them while the v10 API remains deployed.

## Activation gates

The Edge Function is deployed but intentionally not scheduled or activated:

1. Add `ALPHA_API_KEY` and a newly generated `ALPHA_VIDEO_WORKER_SECRET` under Supabase Dashboard → LOKAL-AI-STAGING → Edge Functions → Secrets. Never put either value in source control or chat.
2. Keep `ALPHA_OUTPUT_HOSTS` unset until Alpha gives an authoritative exact hostname/redirect contract. The worker fails closed while it is missing.
3. Configure a trusted scheduler only after the output-host allowlist is verified. It must call the function with the Staging service-role JWT and `x-worker-secret`; never call it from the browser.
4. No paid Alpha generation has been triggered by this Staging deployment.

The standard `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are read only inside the Edge Function runtime. Do not expose them to the client.

## Verification performed

- Staging schema and private bucket were created without changing Production.
- Verified all seven `alpha_worker_*` RPCs are executable by `service_role` and not by `anon` or `authenticated`.
- Ran a rollback-only SQL smoke test for claim, submit-result, progress, completion, and the three-attempt download retry state machine. Test rows were rolled back.
- Deployed `alpha-video-worker` v1 successfully with JWT verification enabled.
- No scheduler, custom secret, Alpha request, credit debit, legacy resource deletion, `armex-api` replacement, or Production change was performed.
