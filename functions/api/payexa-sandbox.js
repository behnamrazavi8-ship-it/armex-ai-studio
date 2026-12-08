const SUPABASE_URL = "https://znendbwkmcldttugvwnr.supabase.co";
const PAYEXA_SANDBOX_URL = "https://sandbox.pexn.ir/v2/payments";
const PAYEXA_TEST_KEY = "PAYEXA";
const TEST_AMOUNT_IRR = 500000;
const PAYMENT_ID = /^[a-f0-9]{16,64}$/i;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  },
});

const readBody = async (request) => {
  if (request.method === "GET") return {};
  const raw = await request.text();
  if (raw.length > 4096) throw new Error("Request body is too large.");
  try { return raw ? JSON.parse(raw) : {}; } catch { throw new Error("Invalid JSON body."); }
};

const verifyWithSandbox = async (paymentId) => {
  const response = await fetch(PAYEXA_SANDBOX_URL + "/" + encodeURIComponent(paymentId) + "/verify", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${PAYEXA_TEST_KEY}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: "{}",
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 409 && payload?.error?.code === "PAYMENT_NOT_PAID") {
    return { success: true, status: "pending" };
  }
  if (response.status === 409 && payload?.error?.code === "PAYMENT_EXPIRED") {
    return { success: true, status: "expired" };
  }
  if (!response.ok || payload?.ok !== true) {
    return { success: false, error: payload?.error?.message || "Payexa Sandbox verification failed.", status: response.status };
  }
  return {
    success: true,
    status: "verified",
    first_verification: payload?.data?.first_verification === true,
    data: payload.data || null,
  };
};

const isAdminRequest = async (request) => {
  const authorization = request.headers.get("authorization") || "";
  const apiKey = request.headers.get("apikey") || "";
  if (!authorization.startsWith("Bearer ") || !apiKey.startsWith("sb_publishable_")) return false;
  try {
    const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { authorization, apikey: apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return false;
    const user = await response.json();
    return user?.app_metadata?.lokal_payment_admin === true;
  } catch {
    return false;
  }
};

const handle = async ({ request }) => {
  const requestUrl = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": requestUrl.origin,
        "access-control-allow-methods": "POST, GET, OPTIONS",
        "access-control-allow-headers": "authorization, apikey, content-type",
        "cache-control": "no-store",
        "vary": "Origin",
      },
    });
  }

  let body;
  try { body = await readBody(request); } catch (error) {
    return json({ success: false, error: String(error?.message || error) }, 400);
  }

  // Provider callbacks are read-only: they verify only against the Sandbox API.
  // They never touch LOKAL AI orders, payment state, or wallet balances.
  const isCallback = requestUrl.searchParams.get("callback") === "1";
  if (isCallback) {
    const paymentId = String(requestUrl.searchParams.get("payment_id") || body.payment_id || "");
    if (!PAYMENT_ID.test(paymentId)) return json({ success: false, error: "Invalid Sandbox payment ID." }, 400);
    const result = await verifyWithSandbox(paymentId);
    return json(result, result.success ? 200 : 502);
  }

  if (request.method !== "POST") return json({ success: false, error: "Method not allowed." }, 405);
  const origin = request.headers.get("origin");
  if (origin !== requestUrl.origin) return json({ success: false, error: "Invalid request origin." }, 403);
  if (!await isAdminRequest(request)) return json({ success: false, error: "Administrator authentication required." }, 403);

  if (body.action === "create") {
    const orderId = "LOKAL-SBX-" + crypto.randomUUID();
    let response;
    try {
      response = await fetch(PAYEXA_SANDBOX_URL, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${PAYEXA_TEST_KEY}`,
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify({
          amount: TEST_AMOUNT_IRR,
          order_id: orderId,
          callback_url: requestUrl.origin + "/api/payexa-sandbox?callback=1",
          description: "LOKAL AI Sandbox test - no real payment",
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      return json({ success: false, error: "Could not reach Payexa Sandbox." }, 502);
    }
    const payload = await response.json().catch(() => ({}));
    const paymentUrl = payload?.data?.payment_url;
    if (!response.ok || payload?.ok !== true || typeof paymentUrl !== "string") {
      return json({ success: false, error: payload?.error?.message || "Payexa Sandbox could not create the test payment." }, 502);
    }
    let paymentHost = "";
    try { paymentHost = new URL(paymentUrl).hostname; } catch {}
    if (paymentHost !== "sandbox.pexn.ir") {
      return json({ success: false, error: "Sandbox returned an unexpected payment URL host." }, 502);
    }
    return json({
      success: true,
      payment_id: String(payload.data.payment_id || ""),
      order_id: orderId,
      payment_url: paymentUrl,
      amount_irr: TEST_AMOUNT_IRR,
      amount_toman: TEST_AMOUNT_IRR / 10,
      expires_at: payload.data.expires_at || null,
    });
  }

  if (body.action === "verify") {
    const paymentId = String(body.payment_id || "");
    if (!PAYMENT_ID.test(paymentId)) return json({ success: false, error: "Invalid Sandbox payment ID." }, 400);
    const result = await verifyWithSandbox(paymentId);
    return json(result, result.success ? 200 : 502);
  }

  return json({ success: false, error: "Unsupported Sandbox action." }, 400);
};

export const onRequest = handle;
