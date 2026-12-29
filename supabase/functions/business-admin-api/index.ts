import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: Record<string, unknown>, status = 200, cors: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...cors },
  });

const origins = (origin: string | null) => {
  const allowed = origin === "https://preview.lokal-ai.net" ||
    origin === "https://lokal-ai.net" ||
    origin === "https://www.lokal-ai.net" ||
    Boolean(origin && /^https:\/\/[a-z0-9-]+\.armex-ai-studio\.pages\.dev$/i.test(origin));
  return {
    allowed,
    headers: {
      ...(allowed && origin ? { "access-control-allow-origin": origin } : {}),
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-max-age": "86400",
      "vary": "Origin",
    },
  };
};

const fail = (message: string, status: number, cors: HeadersInit) => json({ success: false, error: message }, status, cors);

Deno.serve(async (request: Request) => {
  const cors = origins(request.headers.get("origin"));
  if (request.method === "OPTIONS") {
    if (!cors.allowed) return new Response(null, { status: 403, headers: cors.headers });
    return new Response(null, { status: 204, headers: cors.headers });
  }
  if (!cors.allowed) return fail("Origin not allowed", 403, cors.headers);
  if (request.method !== "GET" && request.method !== "POST") return fail("Method not allowed", 405, cors.headers);

  const authorization = request.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) return fail("ورود معتبر لازم است.", 401, cors.headers);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return fail("سرویس مدیریت تجاری روی این محیط پیکربندی نشده است.", 503, cors.headers);

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await db.auth.getUser(token);
  const user = authData?.user;
  if (authError || !user?.id) return fail("نشست ورود معتبر نیست یا منقضی شده است.", 401, cors.headers);

  const metadata = user.app_metadata || {};
  const isOwner = metadata.lokal_owner === true || metadata.lokal_payment_admin === true;
  const isPartner = metadata.lokal_business_admin === true;
  if (!isOwner && !isPartner) return fail("دسترسی مدیر تجاری برای این حساب فعال نیست.", 403, cors.headers);
  const actorRole = isOwner ? "owner" : "business_admin";

  const audit = async (action: string, targetId: string | null, details: Record<string, unknown> = {}) => {
    const { error } = await db.from("lokal_business_admin_audit").insert({
      actor_user_id: user.id, actor_role: actorRole, action, target_id: targetId, details,
    });
    if (error) console.error("Business admin audit insert failed", { code: error.code, action });
    return !error;
  };

  const url = new URL(request.url);
  const body = request.method === "POST" ? await request.json().catch(() => null) : null;
  const action = request.method === "GET" ? (url.searchParams.get("action") || "overview") :
    (body && typeof body.action === "string" ? body.action : "");

  try {
    if (request.method === "GET" && action === "overview") {
      const [profiles, payments, usage, images, videos] = await Promise.all([
        db.from("profiles").select("id", { count: "exact", head: true }),
        db.from("armex_payment_orders").select("id", { count: "exact", head: true }),
        db.from("armex_usage").select("id", { count: "exact", head: true }),
        db.from("armex_image_generations").select("id", { count: "exact", head: true }),
        db.from("armex_video_generations").select("id", { count: "exact", head: true }),
      ]);
      const queryError = [profiles, payments, usage, images, videos].find((item) => item.error);
      if (queryError?.error) return fail("گزارش مدیریتی فعلاً قابل دریافت نیست.", 503, cors.headers);

      const { data: transactions, error: transactionError } = await db.from("armex_payment_orders")
        .select("id,user_id,amount,currency,provider,status,created_at,paid_at")
        .order("created_at", { ascending: false }).limit(50);
      if (transactionError) return fail("فهرست تراکنش‌ها فعلاً قابل دریافت نیست.", 503, cors.headers);

      const recent = (transactions || []).map((row: Record<string, unknown>) => ({
        id: row.id,
        user_id: row.user_id,
        amount: Number(row.amount || 0),
        amount_toman: String(row.currency || "").toUpperCase() === "IRR" ? Math.floor(Number(row.amount || 0) / 10) : null,
        currency: row.currency,
        provider: row.provider,
        status: row.status,
        created_at: row.created_at,
        paid_at: row.paid_at,
      }));
      return json({
        success: true,
        role: actorRole,
        stats: {
          profile_count: profiles.count || 0,
          transaction_count: payments.count || 0,
          chat_usage_count: usage.count || 0,
          image_job_count: images.count || 0,
          video_job_count: videos.count || 0,
        },
        transactions: recent,
        data_scope: "staging_or_current_project",
      }, 200, cors.headers);
    }

    if (request.method === "GET" && action === "tariff_requests") {
      let query = db.from("lokal_business_tariff_requests")
        .select("id,model_key,proposed_price_toman,reason,status,submitted_by,reviewed_by,review_note,created_at,reviewed_at")
        .order("created_at", { ascending: false }).limit(100);
      if (!isOwner) query = query.eq("submitted_by", user.id);
      const { data, error } = await query;
      if (error) return fail("درخواست‌های تعرفه فعلاً قابل دریافت نیست.", 503, cors.headers);
      return json({ success: true, requests: data || [] }, 200, cors.headers);
    }

    if (request.method === "GET" && action === "audit") {
      if (!isOwner) return fail("فقط مالک می‌تواند گزارش تغییرات مدیریتی را ببیند.", 403, cors.headers);
      const { data, error } = await db.from("lokal_business_admin_audit")
        .select("id,actor_user_id,actor_role,action,target_id,details,created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (error) return fail("گزارش رویدادهای مدیریتی فعلاً قابل دریافت نیست.", 503, cors.headers);
      return json({ success: true, events: data || [] }, 200, cors.headers);
    }

    if (request.method === "POST" && action === "submit_tariff_request") {
      if (!body || typeof body.model_key !== "string" || typeof body.reason !== "string") {
        return fail("اطلاعات درخواست تعرفه کامل نیست.", 400, cors.headers);
      }
      const modelKey = body.model_key.trim().slice(0, 160);
      const reason = body.reason.trim().slice(0, 1200);
      const price = Number(body.proposed_price_toman);
      if (!modelKey || !Number.isSafeInteger(price) || price <= 0 || reason.length < 5) {
        return fail("مدل، قیمت تومانی معتبر و دلیل حداقل پنج‌نویسه‌ای وارد کن.", 400, cors.headers);
      }
      const { data, error } = await db.from("lokal_business_tariff_requests").insert({
        model_key: modelKey, proposed_price_toman: price, reason, submitted_by: user.id,
      }).select("id,model_key,proposed_price_toman,reason,status,created_at").single();
      if (error || !data) return fail("ثبت درخواست تغییر تعرفه انجام نشد.", 503, cors.headers);
      const audited = await audit("tariff_request_submitted", data.id, {
        model_key: modelKey, proposed_price_toman: price,
      });
      if (!audited) return fail("درخواست ثبت شد اما ثبت گزارش ممیزی کامل نشد؛ برای بررسی با مالک تماس بگیر.", 503, cors.headers);
      return json({ success: true, request: data, message: "درخواست برای بررسی مالک ثبت شد؛ تعرفهٔ فعال هنوز تغییر نکرده است." }, 201, cors.headers);
    }

    if (request.method === "POST" && action === "review_tariff_request") {
      if (!isOwner) return fail("فقط مالک می‌تواند درخواست تعرفه را تأیید یا رد کند.", 403, cors.headers);
      const requestId = typeof body?.request_id === "string" ? body.request_id : "";
      const decision = body?.decision === "approve" ? "approved" : body?.decision === "reject" ? "rejected" : "";
      const note = typeof body?.review_note === "string" ? body.review_note.trim().slice(0, 1200) : null;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) || !decision) {
        return fail("درخواست یا تصمیم بررسی معتبر نیست.", 400, cors.headers);
      }
      const { data, error } = await db.from("lokal_business_tariff_requests").update({
        status: decision, reviewed_by: user.id, review_note: note, reviewed_at: new Date().toISOString(),
      }).eq("id", requestId).eq("status", "pending")
        .select("id,model_key,proposed_price_toman,status,reviewed_at").maybeSingle();
      if (error || !data) return fail("درخواست پیدا نشد یا قبلاً بررسی شده است.", 409, cors.headers);
      const audited = await audit("tariff_request_" + decision, requestId, {
        model_key: data.model_key, proposed_price_toman: data.proposed_price_toman, review_note: note,
      });
      if (!audited) return fail("تصمیم ثبت شد اما گزارش ممیزی کامل نشد؛ وضعیت را دوباره بررسی کن.", 503, cors.headers);
      return json({ success: true, request: data, message: "تصمیم مالک ثبت شد. تغییر قیمت فعال نیازمند انتشار جداگانه است." }, 200, cors.headers);
    }

    return fail("درخواست مدیریتی ناشناخته است.", 404, cors.headers);
  } catch (error) {
    console.error("Business admin API failed", {
      actorRole, action,
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
    });
    return fail("درخواست مدیریتی با خطا روبه‌رو شد.", 500, cors.headers);
  }
});
