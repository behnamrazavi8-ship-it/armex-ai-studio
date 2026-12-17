import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ success: false, error: "method_not_allowed" }, 405);
  const expected = Deno.env.get("CLOUDFLARE_USAGE_SYNC_SECRET")?.trim() || "";
  const supplied = request.headers.get("x-usage-sync-secret") || "";
  if (expected.length < 32 || supplied.length !== expected.length) return json({ success: false, error: "unauthorized" }, 401);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  if (diff !== 0) return json({ success: false, error: "unauthorized" }, 401);

  const accountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID")?.trim().replace(/^ID(?=[0-9a-f]{32}$)/i, "") || "";
  const analyticsToken = Deno.env.get("CLOUDFLARE_ANALYTICS_API_TOKEN")?.trim() || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim() || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() || "";
  if (!/^[0-9a-f]{32}$/i.test(accountId) || !analyticsToken || !supabaseUrl || !serviceKey) {
    return json({ success: false, error: "analytics_sync_not_configured" }, 503);
  }

  // Use one timestamp for both the UTC bucket and the exclusive query end.
  // This prevents a sync started at midnight UTC from mixing two quota days.
  const snapshotAt = new Date();
  const usageDate = snapshotAt.toISOString().slice(0, 10);
  const start = usageDate + "T00:00:00Z";
  // Cloudflare Analytics can lag ingestion. The exact watermark is ten minutes
  // behind wall clock; local settled reservations cover only later requests.
  const analyticsThroughAt = new Date(Math.max(Date.parse(start), snapshotAt.getTime() - 10 * 60 * 1000));
  const end = analyticsThroughAt.toISOString();
  const query = `query($account: string!, $start: Time!, $end: Time!) {
    viewer {
      accounts(filter: {accountTag: $account}) {
        aiInferenceAdaptiveGroups(
          limit: 1,
          filter: {datetime_geq: $start, datetime_lt: $end}
        ) {
          sum { totalNeurons }
          confidence(level: 0.95) {
            sum {
              totalNeurons { estimate lower upper sampleSize }
            }
          }
        }
      }
    }
  }`;
  try {
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: "Bearer " + analyticsToken, "content-type": "application/json" },
      body: JSON.stringify({ query, variables: { account: accountId, start, end } }),
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || (Array.isArray(result.errors) && result.errors.length)) {
      console.error("Cloudflare analytics query failed", { status: response.status, errors: result?.errors?.length || 0 });
      return json({ success: false, error: "cloudflare_analytics_query_failed" }, 502);
    }
    const accounts = result?.data?.viewer?.accounts;
    if (!Array.isArray(accounts) || accounts.length !== 1 || !Array.isArray(accounts[0]?.aiInferenceAdaptiveGroups)) {
      console.error("Cloudflare analytics returned no account aggregate", { account_count: Array.isArray(accounts) ? accounts.length : 0 });
      return json({ success: false, error: "cloudflare_analytics_account_missing" }, 502);
    }
    const groups = accounts[0].aiInferenceAdaptiveGroups;
    const totals = groups.reduce((acc: { estimate: number; lower: number; upper: number; sampleSize: number }, group: any) => {
      const confidence = group?.confidence?.sum?.totalNeurons;
      if (!confidence) throw new Error("cloudflare_analytics_confidence_missing");
      const estimate = Number(confidence.estimate);
      const lower = Number(confidence.lower);
      const upper = Number(confidence.upper);
      const sampleSize = Number(confidence.sampleSize ?? 0);
      if (![estimate, lower, upper, sampleSize].every(Number.isFinite) || estimate < 0 || lower < 0 || upper < estimate || lower > estimate || sampleSize < 0) {
        throw new Error("cloudflare_analytics_confidence_invalid");
      }
      return {
        estimate: acc.estimate + estimate,
        lower: acc.lower + lower,
        upper: acc.upper + upper,
        sampleSize: acc.sampleSize + sampleSize,
      };
    }, { estimate: 0, lower: 0, upper: 0, sampleSize: 0 });
    if (![totals.estimate, totals.lower, totals.upper, totals.sampleSize].every(Number.isFinite) || totals.upper < totals.estimate) {
      return json({ success: false, error: "cloudflare_analytics_value_invalid" }, 502);
    }
    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await db.rpc("armex_set_cloudflare_ai_analytics_usage", {
      p_usage_date: usageDate,
      p_analytics_through_at: end,
      p_analytics_neurons: Math.ceil(totals.upper),
      p_estimate_neurons: Math.ceil(totals.estimate),
      p_lower_neurons: Math.floor(totals.lower),
      p_sample_size: Math.floor(totals.sampleSize),
    });
    if (error) throw new Error("analytics_usage_write_" + error.code);
    return json({ success: true, usage_date: usageDate, analytics_through_at: end, analytics_neurons: Math.ceil(totals.upper), analytics_estimate_neurons: Math.ceil(totals.estimate), analytics_lower_neurons: Math.floor(totals.lower), analytics_sample_size: Math.floor(totals.sampleSize), confidence_level: 0.95, synced_at: new Date().toISOString() });
  } catch (error) {
    console.error("Cloudflare analytics sync failed", error instanceof Error ? error.message : "unknown");
    return json({ success: false, error: "analytics_sync_failed" }, 502);
  }
});
