const BASE = "https://api.appalpha.ir/v1";

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing required secret: " + name);
  return value;
}

async function getJson(path: string, key: string, authMode: "bearer" | "x-api-key") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const authHeader = authMode === "bearer"
      ? { Authorization: "Bearer " + key }
      : { "X-API-Key": key };
    const response = await fetch(BASE + path, {
      method: "GET",
      headers: { ...authHeader, Accept: "application/json" },
      signal: controller.signal,
    });
    const body = await response.text();
    let payload: any;
    try { payload = JSON.parse(body); }
    catch { throw new Error("Alpha returned non-JSON for " + path + " (" + authMode + ", HTTP " + response.status + ")"); }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "not_provided";
      console.error("GET", path, authMode, "HTTP", response.status, "code", code);
      throw new Error("Read-only Alpha request failed");
    }
    return {
      payload,
      http_status: response.status,
      content_type: response.headers.get("content-type"),
      body_bytes: new TextEncoder().encode(body).length,
    };
  } finally {
    clearTimeout(timer);
  }
}

function describeShape(payload: any) {
  if (Array.isArray(payload)) return { top_level_type: "array", count: payload.length };
  if (payload === null) return { top_level_type: "null" };
  if (typeof payload !== "object") return { top_level_type: typeof payload };
  const keys = Object.keys(payload).slice(0, 20);
  const arrays = Object.fromEntries(
    keys.filter((key) => Array.isArray(payload[key]))
      .map((key) => [key, payload[key].length]),
  );
  return { top_level_type: "object", keys, array_fields: arrays };
}

function listItems(payload: any): any[] | null {
  if (Array.isArray(payload)) return payload;
  for (const key of ["generations", "items", "data"]) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return null;
}

function safeRecordSummary(record: any) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const allowed = [
    "id", "generation_id", "job_id", "status", "state", "model",
    "created_at", "updated_at", "completed_at", "cost_toman",
  ];
  const summary: Record<string, string | number | boolean | null> = {};
  for (const key of allowed) {
    const value = record[key];
    if (["string", "number", "boolean"].includes(typeof value) || value === null) {
      if (value !== undefined) summary[key] = value;
    }
  }
  return { available_keys: Object.keys(record).slice(0, 40), safe_fields: summary };
}


const TARGET_GENERATION_ID = "e2ed630e-5163-40e8-8e5c-de5f0b878218";

function safeGenerationDetails(payload: any) {
  const candidates = [payload, payload?.data, payload?.generation, payload?.result]
    .filter((value) => value && typeof value === "object" && !Array.isArray(value));
  const allowed = [
    "id", "generation_id", "job_id", "status", "state", "model",
    "created_at", "updated_at", "completed_at", "finished_at",
    "cost_toman", "price_toman", "progress", "error_code",
  ];
  const fields: Record<string, string | number | boolean | null> = {};
  let outputHost: string | null = null;
  for (const candidate of candidates) {
    for (const key of allowed) {
      const value = candidate[key];
      if (value !== undefined && (["string", "number", "boolean"].includes(typeof value) || value === null)) {
        fields[key] = value;
      }
    }
    for (const key of ["output", "output_url", "video_url", "url"]) {
      const value = candidate[key];
      const rawUrl = typeof value === "string" ? value
        : value && typeof value === "object" && typeof value.url === "string" ? value.url
        : null;
      if (rawUrl) {
        try { outputHost = new URL(rawUrl).hostname; } catch { outputHost = "unparseable"; }
      }
    }
  }
  return { safe_fields: fields, output_url_host_only: outputHost };
}


async function probeOutputHead(rawUrl: string) {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return { probe: "skipped", reason: "invalid_url" }; }
  // Restrict the diagnostic itself to the host observed in the actual Alpha
  // generation response. Do not follow redirects or print the signed URL.
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "api.appalpha.ir" ||
      url.username || url.password || (url.port && url.port !== "443")) {
    return { probe: "skipped", reason: "host_or_scheme_not_approved" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
      headers: { Accept: "video/mp4, application/octet-stream;q=0.9, */*;q=0.1" },
    });
    const location = response.headers.get("location");
    let redirectHost: string | null = null;
    if (location) {
      try { redirectHost = new URL(location, url).hostname; } catch { redirectHost = "unparseable"; }
    }
    return {
      probe: "completed",
      http_status: response.status,
      content_type: response.headers.get("content-type"),
      content_length: response.headers.get("content-length"),
      redirect_host_only: redirectHost,
      redirect_followed: false,
    };
  } catch (error) {
    return {
      probe: "failed",
      error_name: error instanceof Error ? error.name : "unknown",
      // Never include request URL, query string, or provider response text.
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const key = required("ALPHA_API_KEY");
  console.log("Performing read-only Alpha reconciliation; no generation POST will be sent.");

  const balanceResult = await getJson("/balance", key, "bearer");
  const balance = balanceResult.payload;
  console.log("Balance endpoint transport:", JSON.stringify({
    http_status: balanceResult.http_status,
    content_type: balanceResult.content_type,
    body_bytes: balanceResult.body_bytes,
  }));
  console.log("Balance:", JSON.stringify({
    balance_toman: balance?.balance_toman ?? null,
    held_toman: balance?.held_toman ?? null,
    available_toman: balance?.available_toman ?? null,
    requests: balance?.requests ?? null,
    spent_toman: balance?.spent_toman ?? null,
  }));


  // Inspect the already-paid generation by ID and its progress endpoint.
  // These are GET requests only; output URLs and query strings are never logged.
  for (const endpoint of [
    "/generations/" + TARGET_GENERATION_ID,
    "/generations/" + TARGET_GENERATION_ID + "/progress",
  ]) {
    const detail = await getJson(endpoint, key, "bearer");
    console.log("Target generation endpoint:", JSON.stringify({
      endpoint,
      http_status: detail.http_status,
      content_type: detail.content_type,
      body_bytes: detail.body_bytes,
    }));
    console.log("Target generation safe details:", JSON.stringify(safeGenerationDetails(detail.payload)));

    const generationObject = detail.payload?.data ?? detail.payload?.generation ?? detail.payload;
    const outputUrl = typeof generationObject?.output?.url === "string"
      ? generationObject.output.url
      : typeof generationObject?.output === "string" ? generationObject.output : null;
    if (endpoint === "/generations/" + TARGET_GENERATION_ID && outputUrl) {
      console.log("Existing output HEAD metadata (no body, no redirects followed):", JSON.stringify(await probeOutputHead(outputUrl)));
    }

    console.log("Target generation response shape:", JSON.stringify(describeShape(detail.payload)));
  }

  // Both authentication styles are explicitly documented by Alpha. Comparing
  // them is GET-only and helps detect whether the list route handles auth
  // differently from the balance route.
  const bearerList = await getJson("/generations", key, "bearer");
  const xApiKeyList = await getJson("/generations", key, "x-api-key");

  for (const [mode, result] of [["bearer", bearerList], ["x-api-key", xApiKeyList]] as const) {
    console.log("Generations endpoint (" + mode + ") transport:", JSON.stringify({
      http_status: result.http_status,
      content_type: result.content_type,
      body_bytes: result.body_bytes,
    }));
    console.log("Generations response shape (" + mode + "):", JSON.stringify(describeShape(result.payload)));
    const items = listItems(result.payload);
    console.log("Recent request count (" + mode + "):", items?.length ?? null);
    if (mode === "bearer" && items && items.length > 0) {
      console.log("Most recent request safe summary:", JSON.stringify(safeRecordSummary(items[0])));
    }
  }

  const bearerCount = listItems(bearerList.payload)?.length ?? null;
  const alternateCount = listItems(xApiKeyList.payload)?.length ?? null;
  console.log("Auth comparison:", JSON.stringify({
    list_counts_match: bearerCount === alternateCount,
    bearer_count: bearerCount,
    x_api_key_count: alternateCount,
  }));
  if (typeof balance?.requests === "number" && bearerCount !== null && balance.requests > bearerCount) {
    console.log("RECONCILIATION_NOTE: balance request counter exceeds returned recent-list count.");
  }
  console.log("Reconciliation complete. GET only; no POST; raw output URL and query string were never printed.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Read-only reconciliation failed");
  Deno.exit(1);
});
