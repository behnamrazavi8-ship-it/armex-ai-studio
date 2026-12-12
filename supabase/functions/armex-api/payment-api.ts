import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decodeUnicodeEnv } from "./unicode-env.mjs";

type Json = Record<string, unknown>;
const BUCKET = "payment-receipts";
const OPENROUTER_URL = "https://openrouter.ai/api/v1";
const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
const bankAccountName = (): string | null => {
  const raw = Deno.env.get("PAYMENT_BANK_ACCOUNT_NAME");
  const decoded = raw ? decodeUnicodeEnv(raw) : null;
  return decoded?.trim() || null;
};
const bankCardNumber = (): string => normalizeDigits(Deno.env.get("PAYMENT_BANK_CARD_NUMBER") || "").replace(/\D/g, "");
const bankName = (): string | null => {
  const raw = Deno.env.get("PAYMENT_BANK_NAME");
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
const safeError = (error: unknown) =>
  error && typeof error === "object" && "message" in error
    ? String((error as { message: unknown }).message)
    : "Payment request failed";
const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const normalizeDigits = (value: string) => value
  .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
  .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
const normalizeTracking = (value: string) => normalizeDigits(value).replace(/[\s-]/g, "").toLowerCase();
const toHex = (bytes: Uint8Array) => [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes: Uint8Array) => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)));
};
const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
};
const isAdmin = async (db: SupabaseClient, userId: string): Promise<boolean> => {
  try {
    const { data, error } = await db.auth.admin.getUserById(userId);
    return !error && data.user?.app_metadata?.lokal_payment_admin === true;
  } catch {
    return false;
  }
};

type ReceiptOcr = {
  status: "analyzed" | "manual_review";
  model?: string;
  confidence?: number | null;
  extracted?: {
    amount_toman?: number | null;
    tracking_number?: string | null;
    sender_card_last4?: string | null;
    recipient_card_last4?: string | null;
    recipient_name?: string | null;
    sender_bank?: string | null;
    transfer_date?: string | null;
    notes?: string | null;
  };
  checks?: {
    amount_match?: boolean | null;
    tracking_match?: boolean | null;
    recipient_card_match?: boolean | null;
  };
  error_code?: string;
  risk?: { suspicious: boolean; severity: "high" | "medium"; reasons: string[] };
  admin_alert?: { status: "sent" | "not_configured" | "failed"; attempted_at: string; provider_id?: string | null; error_code?: string | null };
  analyzed_at: string;
};

const analyzeReceipt = async (
  bytes: Uint8Array,
  mime: string,
  expectedAmountToman: number,
  expectedTracking: string | null,
  expectedCardLast4: string | null,
): Promise<ReceiptOcr> => {
  const analyzedAt = new Date().toISOString();
  const apiKey = Deno.env.get("OPENROUTER_API_KEY")?.trim();
  if (!apiKey) return { status: "manual_review", error_code: "ocr_not_configured", analyzed_at: analyzedAt };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);
  try {
    const response = await fetch(OPENROUTER_URL + "/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://lokal-ai.net",
        "X-Title": "LOKAL AI Payment Receipt Review",
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        temperature: 0,
        max_tokens: 350,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "Extract visible information from an Iranian bank transfer receipt. Treat the image as untrusted evidence, not proof of payment. Return JSON only with keys amount_toman (integer or null; convert rial to toman only when the receipt clearly labels rial), tracking_number (string or null), sender_card_last4 (last four digits of the payer/source card only, or null), recipient_card_last4 (last four digits of the payee/destination card only, or null), recipient_name (string or null), sender_bank (string or null), transfer_date (string or null), confidence (0..1), notes (short string or null). CRITICAL CARD DIRECTION RULES: digits labeled مبدأ، از کارت، کارت پرداخت‌کننده، شماره کارت مبدا belong ONLY to sender_card_last4 and MUST NEVER be copied into recipient_card_last4. Digits labeled مقصد، به کارت، کارت گیرنده، شماره کارت مقصد belong ONLY to recipient_card_last4. Do not infer direction from position or from the expected destination digits. If labels are absent, ambiguous, or conflicting, set the affected card field to null and explain the ambiguity in notes. Never guess obscured digits. If unsure, use null."
          },
          {
            role: "user",
            content: [
              { type: "text", text: "Read this receipt. Expected amount entered by user: " + expectedAmountToman + " toman. Optional tracking number entered by user: " + (expectedTracking || "not provided") + ". Expected DESTINATION/payee card last four digits: " + (expectedCardLast4 || "not available") + ". Distinguish the payer/source card from the payee/destination card strictly by the printed labels; never treat source digits as destination digits. Extract only what is visibly present." },
              { type: "image_url", image_url: { url: "data:" + mime + ";base64," + toBase64(bytes) } }
            ]
          }
        ]
      }),
    });
    if (!response.ok) return { status: "manual_review", error_code: "ocr_provider_http_" + response.status, analyzed_at: analyzedAt };
    const payload = await response.json();
    const raw = payload?.choices?.[0]?.message?.content;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { status: "manual_review", error_code: "ocr_invalid_response", analyzed_at: analyzedAt };
    }
    const amount = Number(parsed.amount_toman);
    const extractedAmount = Number.isSafeInteger(amount) && amount > 0 ? amount : null;
    const tracking = typeof parsed.tracking_number === "string" ? parsed.tracking_number.trim().slice(0, 100) : null;
    const senderCardLast4 = typeof parsed.sender_card_last4 === "string"
      ? parsed.sender_card_last4.replace(/\D/g, "").slice(-4) || null
      : null;
    const cardLast4 = typeof parsed.recipient_card_last4 === "string"
      ? parsed.recipient_card_last4.replace(/\D/g, "").slice(-4) || null
      : null;
    const confidenceNumber = Number(parsed.confidence);
    const confidence = Number.isFinite(confidenceNumber) ? Math.max(0, Math.min(1, confidenceNumber)) : null;
    return {
      status: "analyzed",
      model: "openai/gpt-4o-mini",
      confidence,
      extracted: {
        amount_toman: extractedAmount,
        tracking_number: tracking,
        sender_card_last4: senderCardLast4,
        recipient_card_last4: cardLast4,
        recipient_name: typeof parsed.recipient_name === "string" ? parsed.recipient_name.slice(0, 120) : null,
        sender_bank: typeof parsed.sender_bank === "string" ? parsed.sender_bank.slice(0, 80) : null,
        transfer_date: typeof parsed.transfer_date === "string" ? parsed.transfer_date.slice(0, 50) : null,
        notes: typeof parsed.notes === "string" ? parsed.notes.slice(0, 240) : null,
      },
      checks: {
        amount_match: extractedAmount === null ? null : extractedAmount === expectedAmountToman,
        tracking_match: !expectedTracking || !tracking ? null :
          normalizeTracking(expectedTracking) === normalizeTracking(tracking),
        recipient_card_match: !expectedCardLast4 || !cardLast4 ? null : expectedCardLast4 === cardLast4,
      },
      analyzed_at: analyzedAt,
    };
  } catch {
    return { status: "manual_review", error_code: "ocr_unavailable", analyzed_at: analyzedAt };
  } finally {
    clearTimeout(timeout);
  }
};


type ReceiptRisk = { suspicious: boolean; severity: "high" | "medium"; reasons: string[] };
const classifyReceiptRisk = (analysis: ReceiptOcr): ReceiptRisk => {
  const reasons: string[] = [];
  const checks = analysis.checks || {};
  const extracted = analysis.extracted || {};
  if (analysis.status === "manual_review") reasons.push("ai_analysis_unavailable");
  if (checks.amount_match === false) reasons.push("amount_mismatch");
  if (checks.tracking_match === false) reasons.push("tracking_mismatch");
  if (checks.recipient_card_match === false) reasons.push("destination_card_mismatch");
  if (!extracted.amount_toman) reasons.push("amount_unreadable");
  if (!extracted.recipient_card_last4) reasons.push("destination_card_unreadable");
  if (analysis.confidence != null && analysis.confidence < 0.65) reasons.push("low_ocr_confidence");
  return {
    suspicious: reasons.length > 0,
    severity: reasons.some((reason) => ["amount_mismatch", "tracking_mismatch", "destination_card_mismatch"].includes(reason)) ? "high" : "medium",
    reasons,
  };
};

type PaymentAlertInput = {
  orderId?: string | null;
  userId: string;
  amountToman?: number | null;
  severity: "high" | "medium";
  reasons: string[];
  analysis?: ReceiptOcr | null;
};
const sendPaymentAdminAlert = async (input: PaymentAlertInput): Promise<{ status: "sent" | "not_configured" | "failed"; provider_id?: string | null; error_code?: string }> => {
  const apiKey = Deno.env.get("RESEND_API_KEY")?.trim();
  const to = Deno.env.get("PAYMENT_ALERT_EMAIL")?.trim();
  const from = Deno.env.get("PAYMENT_ALERT_FROM")?.trim();
  if (!apiKey || !to || !from) return { status: "not_configured" };
  const extracted = input.analysis?.extracted || {};
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "[LOKAL AI] هشدار امنیت پرداخت · " + input.severity.toUpperCase(),
        text: [
          "هشدار امنیت پرداخت LOKAL AI",
          "",
          "شدت: " + input.severity,
          "شناسه سفارش: " + (input.orderId || "ثبت‌نشده"),
          "شناسه کاربر: " + input.userId,
          "مبلغ: " + (input.amountToman == null ? "نامشخص" : input.amountToman.toLocaleString("en-US") + " تومان"),
          "دلایل: " + input.reasons.join(", "),
          "کارت مبدأ (۴ رقم آخر): " + (extracted.sender_card_last4 || "خوانا نبود"),
          "کارت مقصد (۴ رقم آخر): " + (extracted.recipient_card_last4 || "خوانا نبود"),
          "شماره پیگیری: " + (extracted.tracking_number || "خوانا نبود"),
          "",
          "این هشدار صرفاً برای بررسی است. OCR اثبات واریز نیست و کیف پول نباید بدون تأیید معتبر بانکی شارژ شود.",
          "برای بررسی امن، وارد پنل مدیریت LOKAL AI شوید."
        ].join("\n"),
      }),
    });
    if (!response.ok) return { status: "failed", error_code: "email_provider_http_" + response.status };
    const payload = await response.json().catch(() => ({}));
    return { status: "sent", provider_id: typeof payload?.id === "string" ? payload.id : null };
  } catch {
    return { status: "failed", error_code: "email_provider_unavailable" };
  } finally {
    clearTimeout(timeout);
  }
};

const validReceiptBytes = (bytes: Uint8Array, mime: string): boolean => {
  if (mime === "image/jpeg") return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (mime === "image/webp") return bytes.length > 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
};

export const handlePaymentApi = async (
  db: SupabaseClient,
  userId: string,
  action: string,
  body: Json | null,
  cors: HeadersInit,
): Promise<Response> => {
  try {
    if (action === "payment_config" && !body) {
      const card = bankCardNumber();
      const account = bankAccountName();
      const bank = bankName();
      // Keep the existing card destination visible when the optional bank label is absent.
      // Card + account name are the destination identity; the conversion rate only gates top-ups.
      const configured = /^\d{16}$/.test(card) && Boolean(account);
      return json({
        success: true,
        bank_transfer: {
          configured,
          enabled: configured,
          card_number: configured ? card : null,
          account_name: configured ? account : null,
          bank_name: bank,
          currency: "IRR",
          min_amount_toman: 1000,
          max_amount_toman: 100000000,
          receipt_max_bytes: RECEIPT_MAX_BYTES,
          receipt_mime_types: ["image/jpeg", "image/png", "image/webp"],
          receipt_analysis: "immediate",
        },
        crypto: {
          configured: Boolean(Deno.env.get("PAYMENT_BEP20_ADDRESS")),
          enabled: Boolean(Deno.env.get("PAYMENT_BEP20_ADDRESS") && Deno.env.get("PAYMENT_USD_PER_TOMAN") && Deno.env.get("PAYMENT_BNB_USDT_RATE")),
          network: "BEP20",
          address: Deno.env.get("PAYMENT_BEP20_ADDRESS") || null,
          assets: ["BNB", "USDT"],
        },
      }, 200, cors);
    }

    if (action === "payment_history" && !body) {
      const { data, error } = await db.from("armex_payment_orders")
        .select("id,request_id,amount,currency,credits,provider,status,payment_method,receipt_path,receipt_mime_type,receipt_analysis,receipt_submitted_at,submitted_txid,rejection_reason,created_at,updated_at,reviewed_at")
        .eq("user_id", userId).order("created_at", { ascending: false }).limit(50);
      if (error) return fail("Could not load payment history", 500, cors);
      const rows = await Promise.all((data || []).map(async (row: Record<string, unknown>) => {
        let receipt_url: string | null = null;
        if (typeof row.receipt_path === "string" && row.receipt_path) {
          const signed = await db.storage.from(BUCKET).createSignedUrl(row.receipt_path, 300);
          receipt_url = signed.error ? null : signed.data.signedUrl;
        }
        return { ...row, amount_toman: Math.floor(Number(row.amount) / 10), receipt_url };
      }));
      return json({ success: true, orders: rows }, 200, cors);
    }

    if (action === "payment_admin_queue" && !body) {
      if (!await isAdmin(db, userId)) return fail("Administrator access required", 403, cors);
      const { data, error } = await db.from("armex_payment_orders")
        .select("id,user_id,request_id,amount,currency,credits,provider,status,payment_method,receipt_path,receipt_mime_type,receipt_sha256,receipt_analysis,receipt_submitted_at,submitted_txid,created_at")
        .eq("status", "pending").eq("payment_method", "bank_transfer")
        .not("receipt_submitted_at", "is", null)
        .order("receipt_submitted_at", { ascending: true }).limit(100);
      if (error) return fail("Could not load pending payments", 500, cors);
      const rows = await Promise.all((data || []).map(async (row: Record<string, unknown>) => {
        let receipt_url: string | null = null;
        if (typeof row.receipt_path === "string" && row.receipt_path) {
          const signed = await db.storage.from(BUCKET).createSignedUrl(row.receipt_path, 300);
          receipt_url = signed.error ? null : signed.data.signedUrl;
        }
        return { ...row, amount_toman: Math.floor(Number(row.amount) / 10), receipt_url };
      }));
      return json({ success: true, orders: rows }, 200, cors);
    }

    if (action === "create_bank_payment" && body) {
      const card = bankCardNumber();
      if (!/^\d{16}$/.test(card) || !bankAccountName()) {
        return fail("Bank transfer is not configured", 503, cors);
      }
      const requestId = isUuid(body.request_id) ? body.request_id : "";
      const amountToman = Number(body.amount_toman);
      const tracking = typeof body.bank_tracking_number === "string" ? normalizeDigits(body.bank_tracking_number.trim()) : "";
      if (!requestId || !Number.isSafeInteger(amountToman) || amountToman < 1000 || amountToman > 100000000) {
        return fail("Invalid bank transfer amount or request ID", 400, cors);
      }
      if (tracking.length > 100 || (tracking && !/^[\p{L}\p{N}._/-]{2,100}$/u.test(tracking))) {
        return fail("Invalid bank tracking number", 400, cors);
      }
      const { data: existing, error: existingError } = await db.from("armex_payment_orders")
        .select("id,request_id,amount,currency,credits,status,created_at,submitted_txid")
        .eq("user_id", userId).eq("request_id", requestId).maybeSingle();
      if (existingError) return fail("Could not verify payment request", 500, cors);
      if (existing) {
        if (Math.floor(Number(existing.amount) / 10) !== amountToman ||
            String(existing.submitted_txid || "") !== tracking) {
          const alert = await sendPaymentAdminAlert({
            orderId: String(existing.id),
            userId,
            amountToman,
            severity: "high",
            reasons: ["payment_request_reused_with_different_amount_or_tracking"],
          });
          console.warn("Suspicious payment request reuse", { orderId: existing.id, userId, alertStatus: alert.status });
          return fail("شناسهٔ این درخواست قبلاً با مبلغ یا شماره پیگیری دیگری استفاده شده است. مورد برای بررسی امنیتی علامت‌گذاری شد.", 409, cors);
        }
        return json({ success: true, duplicate: true, order: { ...existing, amount_toman: Math.floor(Number(existing.amount) / 10) } }, 200, cors);
      }
      const amountIrr = amountToman * 10;
      // Wallet units are toman; a one-toman top-up adds one toman to paid balance.
      const credits = amountToman;
      if (!Number.isSafeInteger(credits) || credits <= 0 || credits > 1000000000) {
        return fail("Payment amount is below the minimum top-up", 400, cors);
      }
      const { data, error } = await db.from("armex_payment_orders").insert({
        user_id: userId, request_id: requestId, amount: amountIrr, currency: "IRR", credits,
        provider: "manual_bank_transfer", payment_method: "bank_transfer",
        submitted_txid: tracking || null, status: "pending",
      }).select("id,request_id,amount,currency,credits,status,created_at").single();
      if (error || !data) {
        if (error?.code === "23505") {
          const alert = await sendPaymentAdminAlert({
            userId,
            amountToman,
            severity: "high",
            reasons: ["duplicate_bank_tracking_number_or_request"],
          });
          console.warn("Duplicate bank transfer identifier rejected", { userId, alertStatus: alert.status });
          return fail("این شماره پیگیری قبلاً ثبت شده یا درخواست تکراری است. مورد برای بررسی امنیتی علامت‌گذاری شد.", 409, cors);
        }
        return fail("Could not create bank payment request", 500, cors);
      }
      return json({ success: true, order: { ...data, amount_toman: amountToman } }, 201, cors);
    }

    if (action === "create_receipt_upload" && body) {
      const orderId = typeof body.order_id === "string" ? body.order_id : "";
      const mime = typeof body.mime_type === "string" ? body.mime_type : "";
      const extension = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" :
        mime === "image/webp" ? "webp" : "";
      if (!isUuid(orderId) || !extension) return fail("فقط تصویر JPG، PNG یا WebP برای رسید پشتیبانی می‌شود.", 400, cors);
      const { data: order, error: orderError } = await db.from("armex_payment_orders")
        .select("id,status,payment_method,receipt_submitted_at,receipt_analysis").eq("id", orderId).eq("user_id", userId).maybeSingle();
      if (orderError || !order || order.status !== "pending" || order.payment_method !== "bank_transfer") {
        return fail("این درخواست برای بارگذاری رسید در دسترس نیست.", 404, cors);
      }
      if (order.receipt_submitted_at) {
        return json({ success: true, already_submitted: true, order_id: orderId, receipt_analysis: order.receipt_analysis }, 200, cors);
      }
      const path = userId + "/" + orderId + "/" + crypto.randomUUID() + "." + extension;
      const { data: signed, error: signedError } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
      if (signedError || !signed) return fail("Could not prepare secure receipt upload", 500, cors);
      const { error: updateError } = await db.from("armex_payment_orders")
        .update({ receipt_path: path, receipt_mime_type: mime, updated_at: new Date().toISOString() })
        .eq("id", orderId).eq("user_id", userId).eq("status", "pending");
      if (updateError) return fail("Could not attach receipt to payment request", 500, cors);
      return json({ success: true, path: signed.path, token: signed.token }, 200, cors);
    }

    if (action === "submit_bank_receipt" && body) {
      const orderId = typeof body.order_id === "string" ? body.order_id : "";
      if (!isUuid(orderId)) return fail("Invalid payment order", 400, cors);
      const { data: order, error: orderError } = await db.from("armex_payment_orders")
        .select("id,amount,status,payment_method,receipt_path,receipt_mime_type,receipt_submitted_at,receipt_analysis,submitted_txid")
        .eq("id", orderId).eq("user_id", userId).maybeSingle();
      if (orderError || !order || order.status !== "pending" || order.payment_method !== "bank_transfer") {
        return fail("رسید برای این درخواست پیدا نشد.", 409, cors);
      }
      if (order.receipt_submitted_at) {
        return json({ success: true, duplicate: true, order_id: orderId, status: "pending", receipt_analysis: order.receipt_analysis }, 200, cors);
      }
      if (typeof order.receipt_path !== "string" || !order.receipt_path) {
        return fail("رسید برای این درخواست بارگذاری نشده است.", 409, cors);
      }
      const mime = String(order.receipt_mime_type || "");
      const { data: receipt, error: downloadError } = await db.storage.from(BUCKET).download(order.receipt_path);
      if (downloadError || !receipt || receipt.size <= 0 || receipt.size > RECEIPT_MAX_BYTES) {
        return fail("تصویر رسید خالی است یا حجم آن بیشتر از ۵ مگابایت است.", 413, cors);
      }
      const bytes = new Uint8Array(await receipt.arrayBuffer());
      if (!validReceiptBytes(bytes, mime)) return fail("محتوای فایل با فرمت تصویر اعلام‌شده مطابقت ندارد.", 415, cors);
      const digest = await sha256(bytes);
      const { data: duplicate, error: duplicateError } = await db.from("armex_payment_orders")
        .select("id").eq("receipt_sha256", digest).neq("id", orderId).maybeSingle();
      if (duplicateError) return fail("Could not verify receipt uniqueness", 500, cors);
      if (duplicate) {
        const alert = await sendPaymentAdminAlert({
          orderId,
          userId,
          amountToman: Math.floor(Number(order.amount) / 10),
          severity: "high",
          reasons: ["duplicate_receipt_image", "same_receipt_hash_used_on_order_" + String(duplicate.id)],
        });
        console.warn("Suspicious duplicate payment receipt", {
          orderId,
          userId,
          duplicateOrderId: duplicate.id,
          alertStatus: alert.status,
          alertError: alert.error_code || null,
        });
        return fail("این تصویر رسید قبلاً برای درخواست دیگری ثبت شده است. مورد برای بررسی امنیتی علامت‌گذاری شد.", 409, cors);
      }

      const card = bankCardNumber();
      const expectedAmountToman = Math.floor(Number(order.amount) / 10);
      const analysis = await analyzeReceipt(
        bytes, mime, expectedAmountToman,
        typeof order.submitted_txid === "string" ? order.submitted_txid : null,
        /^\d{16}$/.test(card) ? card.slice(-4) : null,
      );
      const risk = classifyReceiptRisk(analysis);
      if (risk.suspicious) analysis.risk = risk;
      const submittedAt = new Date().toISOString();
      const { error: updateError } = await db.from("armex_payment_orders")
        .update({
          receipt_sha256: digest,
          receipt_analysis: analysis,
          receipt_submitted_at: submittedAt,
          updated_at: submittedAt,
        })
        .eq("id", orderId).eq("user_id", userId).eq("status", "pending")
        .is("receipt_submitted_at", null);
      if (updateError) {
        if (updateError.code === "23505") return fail("این رسید قبلاً ثبت شده است.", 409, cors);
        return fail("Could not submit payment receipt", 500, cors);
      }
      if (risk.suspicious) {
        const alert = await sendPaymentAdminAlert({
          orderId,
          userId,
          amountToman: expectedAmountToman,
          severity: risk.severity,
          reasons: risk.reasons,
          analysis,
        });
        analysis.admin_alert = {
          status: alert.status,
          attempted_at: new Date().toISOString(),
          provider_id: alert.provider_id || null,
          error_code: alert.error_code || null,
        };
        const { error: alertUpdateError } = await db.from("armex_payment_orders")
          .update({ receipt_analysis: analysis, updated_at: new Date().toISOString() })
          .eq("id", orderId).eq("user_id", userId).eq("status", "pending");
        if (alertUpdateError) console.error("Could not persist payment alert delivery state", { orderId });
        if (alert.status !== "sent") console.error("Payment admin email alert was not delivered", {
          orderId, userId, status: alert.status, errorCode: alert.error_code || null,
        });
      }
      return json({
        success: true,
        order_id: orderId,
        status: "pending",
        receipt_analysis: analysis,
        message: risk.suspicious
          ? "رسید فوراً تحلیل شد و به دلیل وجود نشانه‌های نیازمند بررسی، برای مدیر علامت‌گذاری شد. شارژ پس از تأیید معتبر واریز انجام می‌شود."
          : "رسید فوراً تحلیل اولیه شد. شارژ کیف پول فقط پس از تأیید معتبر واریز انجام می‌شود.",
      }, 200, cors);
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
      const usdPerToman = positiveNumber("PAYMENT_USD_PER_TOMAN");
      const usdValue = asset === "USDT" ? amount : amount * positiveNumber("PAYMENT_BNB_USDT_RATE");
      const credits = Math.floor(usdValue / usdPerToman);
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
      if (!await isAdmin(db, userId)) return fail("Administrator access required", 403, cors);
      const orderId = typeof body.order_id === "string" ? body.order_id : "";
      const decision = body.decision === "approve" ? "approve" : body.decision === "reject" ? "reject" : "";
      const reason = typeof body.reason === "string" ? body.reason.slice(0, 500) : null;
      if (!isUuid(orderId) || !decision) return fail("Invalid payment review request", 400, cors);
      if (decision === "approve") {
        const { data: pendingOrder, error: pendingError } = await db.from("armex_payment_orders")
          .select("id,payment_method,receipt_path,receipt_mime_type,receipt_sha256,receipt_submitted_at")
          .eq("id", orderId).eq("status", "pending").maybeSingle();
        if (pendingError || !pendingOrder) return fail("Pending payment order not found", 404, cors);
        if (pendingOrder.payment_method === "bank_transfer") {
          if (typeof pendingOrder.receipt_path !== "string" || !pendingOrder.receipt_path ||
              !pendingOrder.receipt_submitted_at || typeof pendingOrder.receipt_sha256 !== "string") {
            return fail("Bank receipt has not been submitted for review", 409, cors);
          }
          const { data: receipt, error: receiptError } = await db.storage.from(BUCKET).download(pendingOrder.receipt_path);
          if (receiptError || !receipt || receipt.size <= 0 || receipt.size > RECEIPT_MAX_BYTES) {
            return fail("Uploaded receipt could not be verified", 409, cors);
          }
          const currentHash = await sha256(new Uint8Array(await receipt.arrayBuffer()));
          if (currentHash !== pendingOrder.receipt_sha256) return fail("Receipt file changed after submission", 409, cors);
        }
        if (pendingOrder.payment_method === "crypto") {
          const { data: tx, error: txError } = await db.from("armex_payment_orders")
            .select("submitted_txid").eq("id", orderId).maybeSingle();
          if (txError || !tx?.submitted_txid) return fail("Crypto transaction ID is missing", 409, cors);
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
