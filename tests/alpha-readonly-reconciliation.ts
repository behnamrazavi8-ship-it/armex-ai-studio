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
    let payload: any;
    try { payload = await response.json(); }
    catch { throw new Error("Alpha returned non-JSON for " + path + " (HTTP " + response.status + ")"); }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "not_provided";
      console.error("GET", path, "HTTP", response.status, "code", code);
      throw new Error("Read-only Alpha request failed");
    }
    return payload;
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

async function main() {
  const key = required("ALPHA_API_KEY");
  console.log("Performing read-only Alpha reconciliation; no generation POST will be sent.");
  const [balance, listing] = await Promise.all([
    getJson("/balance", key),
    getJson("/generations", key),
  ]);
  console.log("Balance:", JSON.stringify({
    balance_toman: balance?.balance_toman ?? null,
    held_toman: balance?.held_toman ?? null,
    available_toman: balance?.available_toman ?? null,
    requests: balance?.requests ?? null,
    spent_toman: balance?.spent_toman ?? null,
  }));

  const rows = Array.isArray(listing) ? listing
    : Array.isArray(listing?.generations) ? listing.generations
    : Array.isArray(listing?.items) ? listing.items
    : Array.isArray(listing?.data) ? listing.data
    : null;
  if (!rows) {
    console.log("List response top-level keys:", Object.keys(listing ?? {}).slice(0, 20).join(", "));
    throw new Error("Could not identify request list array; raw response intentionally not printed.");
  }
  console.log("Recent request count:", rows.length);
  for (const row of rows.slice(0, 50)) console.log("Request:", JSON.stringify(safeRecord(row)));
  console.log("Reconciliation complete. No POST, no generation, no output URL printed.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Read-only reconciliation failed");
  Deno.exit(1);
});
