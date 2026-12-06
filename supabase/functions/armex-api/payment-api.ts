import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decodeUnicodeEnv } from "./unicode-env.mjs";

type Json = Record<string, unknown>;
const BUCKET = "payment-receipts";
const bankAccountName = (): string | null => {
  const raw = Deno.env.get("PAYMENT_BANK_ACCOUNT_NAME");
  return raw ? decodeUnicodeEnv(raw) : null;
};

const env = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing payment configuration: " + name);
  return value;
};
const positiveNumber = (name: string): number => {
  const value = Number(env(name));
  if (!Number.isFinite(value) || value <= 0) throw new Error("Invalid payment configuration: " + name);
  return value;
};
const json = (data: Json, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
const fail = (message: string, status: number, cors: HeadersInit) =>
  json({ success: false, error: message }, status, cors);
const isAdmin = (userId: string): boolean => {
  const configured = Deno.env.get("PAYMENT_ADMIN_USER_ID")?.trim() || "";
  return Boolean(configured) && configured === userId;
};
const safeError = (error: unknown) =>
  error && typeof error === "object" && "message" in error
    ? String((error as { message: unknown }).message)
    : "Payment request failed";

export const handlePaymentApi = async (
  db: SupabaseClient,
  userId: string,
  action: string,
  body: Json | null,
  cors: HeadersInit,
): Promise<Response> => {
  try {
    if (action === "payment_config" && !body) {
      return json({
        success: true,
        bank_transfer: {
          configured: Boolean(Deno.env.get("PAYMENT_BANK_CARD_NUMBER") && bankAccountName()),
          enabled: Boolean(Deno.env.get("PAYMENT_BANK_CARD_NUMBER") && bankAccountName() && Deno.env.get("PAYMENT_IRR_PER_CREDIT")),
          card_number: Deno.env.get("PAYMENT_BANK_CARD_NUMBER") || null,
          account_name: bankAccountName(),
        },
        crypto: {
          configured: Boolean(Deno.env.get("PAYMENT_BEP20_ADDRESS")),
          enabled: Boolean(Deno.env.get("PAYMENT_BEP20_ADDRESS") && Deno.env.get("PAYMENT_USD_PER_CREDIT") && Deno.env.get("PAYMENT_BNB_USDT_RATE")),
          network: "BEP20",
          address: Deno.env.get("PAYMENT_BEP20_ADDRESS") || null,
          assets: ["BNB", "USDT"],
        },
      }, 200, cors);
    }

    if (action === "payment_history" && !body) {
      const { data, error } = await db.from("armex_payment_orders")
        .select("id,amount,currency,credits,provider,status,payment_method,asset,network,receipt_path,submitted_txid,rejection_reason,created_at,updated_at,reviewed_at")
        .eq("user_id", userId).order("created_at", { ascending: false }).limit(50);
      if (error) return fail("Could not load payment history", 500, cors);
      const rows = await Promise.all((data || []).map(async (row: Record<string, unknown>) => {
        let receipt_url: string | null = null;
        if (typeof row.receipt_path === "string" && row.receipt_path) {
          const signed = await db.storage.from(BUCKET).createSignedUrl(row.receipt_path, 300);
          receipt_url = signed.error ? null : signed.data.signedUrl;
        }
        return { ...row, receipt_url };
      }));
      return json({ success: true, orders: rows }, 200, cors);
    }

    if (action === "payment_admin_queue" && !body) {
      if (!isAdmin(userId)) return fail("Administrator access required", 403, cors);
      const { data, error } = await db.from("armex_payment_orders")
        .select("id,user_id,amount,currency,credits,provider,status,payment_method,asset,network,receipt_path,submitted_txid,created_at")
        .eq("status", "pending").order("created_at", { ascending: true }).limit(100);
      if (error) return fail("Could not load pending payments", 500, cors);
      const rows = await Promise.all((data || []).map(async (row: Record<string, unknown>) => {
        let receipt_url: string | null = null;
        if (typeof row.receipt_path === "string" && row.receipt_path) {
          const signed = await db.storage.from(BUCKET).createSignedUrl(row.receipt_path, 300);
          receipt_url = signed.error ? null : signed.data.signedUrl;
        }
        return { ...row, receipt_url };
      }));
      return json({ success: true, orders: rows }, 200, cors);
    }

    if (action === "create_bank_payment" && body) {
      if (!Deno.env.get("PAYMENT_BANK_CARD_NUMBER") || !bankAccountName()) {
        return fail("Bank transfer is not configured", 503, cors);
      }
      const amountToman = Number(body.amount_toman);
      if (!Number.isSafeInteger(amountToman) || amountToman < 1000 || amountToman > 100000000) {
        return fail("Invalid bank transfer amount", 400, cors);
      }
      const irrPerCredit = positiveNumber("PAYMENT_IRR_PER_CREDIT");
      const amountIrr = amountToman * 10;
      const credits = Math.floor(amountIrr / irrPerCredit);
      if (!Number.isSafeInteger(credits) || credits <= 0) return fail("Payment amount is below the minimum top-up", 400, cors);
      const { data, error } = await db.from("armex_payment_orders").insert({
        user_id: userId, amount: amountIrr, currency: "IRR", credits,
        provider: "manual_bank_transfer", payment_method: "bank_transfer",
        status: "pending",
      }).select("id,amount,currency,credits,status,created_at").single();
      if (error || !data) return fail("Could not create bank payment request", 500, cors);
      return json({ success: true, order: data }, 201, cors);
    }

    if (action === "create_receipt_upload" && body) {
      const orderId = typeof body.order_id === "string" ? body.order_id : "";
      const mime = typeof body.mime_type === "string" ? body.mime_type : "";
      const extension = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" :
        mime === "image/webp" ? "webp" : mime === "application/pdf" ? "pdf" : "";
      if (!/^[0-9a-f-]{36}$/i.test(orderId) || !extension) return fail("Invalid receipt upload request", 400, cors);
      const { data: order, error: orderError } = await db.from("armex_payment_orders")
        .select("id,status,payment_method").eq("id", orderId).eq("user_id", userId).maybeSingle();
      if (orderError || !order || order.status !== "pending" || order.payment_method !== "bank_transfer") {
        return fail("Payment order is unavailable for receipt upload", 404, cors);
      }
      const path = userId + "/" + orderId + "/" + crypto.randomUUID() + "." + extension;
      const { data: signed, error: signedError } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
      if (signedError || !signed) return fail("Could not prepare secure receipt upload", 500, cors);
      const { error: updateError } = await db.from("armex_payment_orders")
        .update({ receipt_path: path, updated_at: new Date().toISOString() })
        .eq("id", orderId).eq("user_id", userId).eq("status", "pending");
      if (updateError) return fail("Could not attach receipt to payment request", 500, cors);
      return json({ success: true, path: signed.path, token: signed.token }, 200, cors);
    }

    if (action === "submit_crypto_payment" && body) {
      if (!Deno.env.get("PAYMENT_BEP20_ADDRESS")) return fail("Crypto payments are not configured", 503, cors);
      const asset = body.asset === "BNB" ? "BNB" : body.asset === "USDT" ? "USDT" : "";
      const txid = typeof body.txid === "string" ? body.txid.trim() : "";
      const amount = Number(body.amount);
      if (!asset || body.network !== "BEP20" || !/^0x[a-fA-F0-9]{64}$/.test(txid) ||
          !Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        return fail("Invalid BEP20 payment details", 400, cors);
      }
      const usdPerCredit = positiveNumber("PAYMENT_USD_PER_CREDIT");
      const usdValue = asset === "USDT"
        ? amount
        : amount * positiveNumber("PAYMENT_BNB_USDT_RATE");
      const credits = Math.floor(usdValue / usdPerCredit);
      if (!Number.isSafeInteger(credits) || credits <= 0) return fail("Payment amount is below the minimum top-up", 400, cors);
      const { data, error } = await db.from("armex_payment_orders").insert({
        user_id: userId, amount, currency: asset, credits,
        provider: "manual_bep20", payment_method: "crypto", asset, network: "BEP20",
        submitted_txid: txid, provider_reference: txid, status: "pending",
      }).select("id,amount,currency,credits,status,created_at").single();
      if (error) {
        if (error.code === "23505") return fail("This transaction ID has already been submitted", 409, cors);
        return fail("Could not register crypto payment", 500, cors);
      }
      return json({ success: true, order: data }, 201, cors);
    }

    if (action === "review_payment" && body) {
      if (!isAdmin(userId)) return fail("Administrator access required", 403, cors);
      const orderId = typeof body.order_id === "string" ? body.order_id : "";
      const decision = body.decision === "approve" ? "approve" : body.decision === "reject" ? "reject" : "";
      const reason = typeof body.reason === "string" ? body.reason.slice(0, 500) : null;
      if (!/^[0-9a-f-]{36}$/i.test(orderId) || !decision) return fail("Invalid payment review request", 400, cors);
      if (decision === "approve") {
        const { data: pendingOrder, error: pendingError } = await db.from("armex_payment_orders")
          .select("id,payment_method,receipt_path,submitted_txid")
          .eq("id", orderId).eq("status", "pending").maybeSingle();
        if (pendingError || !pendingOrder) return fail("Pending payment order not found", 404, cors);
        if (pendingOrder.payment_method === "bank_transfer") {
          if (typeof pendingOrder.receipt_path !== "string" || !pendingOrder.receipt_path) {
            return fail("Bank receipt is missing", 409, cors);
          }
          const { data: receipt, error: receiptError } = await db.storage.from(BUCKET).download(pendingOrder.receipt_path);
          if (receiptError || !receipt || receipt.size <= 0) return fail("Uploaded receipt could not be verified", 409, cors);
        }
        if (pendingOrder.payment_method === "crypto" &&
            (typeof pendingOrder.submitted_txid !== "string" || !pendingOrder.submitted_txid)) {
          return fail("Crypto transaction ID is missing", 409, cors);
        }
      }
      const { data, error } = await db.rpc("armex_review_payment_order", {
        p_order_id: orderId,
        p_decision: decision,
        p_admin_user_id: userId,
        p_rejection_reason: reason,
      });
      if (error || data !== true) return fail(safeError(error) || "Payment review failed", 409, cors);
      return json({ success: true, order_id: orderId, status: decision === "approve" ? "approved" : "rejected" }, 200, cors);
    }

    return fail("Unknown payment action", 404, cors);
  } catch (error) {
    console.error("Payment API failed", { action, message: safeError(error) });
    return fail("Payment service is not configured or request failed", 503, cors);
  }
};
