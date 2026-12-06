const BASE = "https://api.appalpha.ir/v1";

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing required secret: " + name);
  return value;
}

async function getJson(path: string, key: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(BASE + path, {
      method: "GET",
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      signal: controller.signal,
    });
    const body = await response.text();
    let payload: any;
    try { payload = JSON.parse(body); }
    catch { throw new Error("Alpha returned non-JSON for " + path + " (HTTP " + response.status + ")"); }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "not_provided";
      console.error("GET", path, "HTTP", response.status, "code", code);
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

function safeRecord(item: any) {
  return {
    id_suffix: typeof item?.id === "string" ? item.id.slice(-8) : null,
    model: typeof item?.model === "string" ? item.model : null,
    status: typeof item?.status === "string" ? item.status : null,
    created_at: item?.created_at ?? null,
    price_toman: item?.price_toman ?? null,
    cost_toman: item?.cost_toman ?? null,
    charged: item?.charged ?? null,
    held_toman: item?.held_toman ?? null,
    has_output_url: typeof item?.output?.url === "string",
    error_code: typeof item?.error?.code === "string" ? item.error.code : null,
    error_message: typeof item?.error?.message === "string"
      ? item.error.message.replace(/[\\r\\n]+/g, " ").slice(0, 180)
      : null,
  };
}

function describeShape(payload: any) {
  if (Array.isArray(payload)) {
    return { top_level_type: "array", count: payload.length };
  }
  if (payload === null) return { top_level_type: "null" };
  if (typeof payload !== "object") {
    return { top_level_type: typeof payload };
  }
  const keys = Object.keys(payload).slice(0, 20);
  const arrays = Object.fromEntries(
    keys.filter((key) => Array.isArray(payload[key]))
      .map((key) => [key, payload[key].length]),
  );
  return { top_level_type: "object", keys, array_fields: arrays };
}

async function main() {
  const key = required("ALPHA_API_KEY");
  console.log("Performing read-only Alpha reconciliation; no generation POST will be sent.");
  const [balanceResult, listingResult] = await Promise.all([
    getJson("/balance", key),
    getJson("/generations", key),
  ]);
  const balance = balanceResult.payload;
  const listing = listingResult.payload;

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

  console.log("Generations endpoint transport:", JSON.stringify({
    http_status: listingResult.http_status,
    content_type: listingResult.content_type,
    body_bytes: listingResult.body_bytes,
  }));
  console.log("Generations response shape:", JSON.stringify(describeShape(listing)));

  const rows = Array.isArray(listing) ? listing
    : Array.isArray(listing?.generations) ? listing.generations
    : Array.isArray(listing?.items) ? listing.items
    : Array.isArray(listing?.data) ? listing.data
    : null;
  if (!rows) {
    throw new Error("Could not identify request list array; raw response intentionally not printed.");
  }
  console.log("Recent request count:", rows.length);
  for (const row of rows.slice(0, 50)) console.log("Request:", JSON.stringify(safeRecord(row)));
  if (typeof balance?.requests === "number" && balance.requests > rows.length) {
    console.log("RECONCILIATION_NOTE: balance request counter exceeds returned recent-list count.");
  }
  console.log("Reconciliation complete. No POST, no generation, no output URL printed.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Read-only reconciliation failed");
  Deno.exit(1);
});
