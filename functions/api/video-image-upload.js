const SUPABASE_URL = "https://znendbwkmcldttugvwnr.supabase.co";
const ALLOWED_BUCKET = "lokal-chat-media";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  },
});

export async function onRequestGet() {
  return json({ success: true, endpoint: "video-image-upload", accepts: "POST" });
}

export async function onRequestPost({ request }) {
  const startedAt = Date.now();
  const requestUrl = new URL(request.url);
  const trace = (stage, fields = {}) => console.log("[video-image-upload]", JSON.stringify({
    stage, elapsed_ms: Date.now() - startedAt, ...fields,
  }));
  const origin = request.headers.get("origin");
  if (!origin || origin !== requestUrl.origin) {
    trace("origin_rejected", { origin_present: Boolean(origin) });
    return json({ success: false, error: "درخواست آپلود از مبدأ مجاز ارسال نشده است." }, 403);
  }

  trace("request_received", { method: request.method, origin_ok: true, content_length: request.headers.get("content-length") || null });
  const apiKey = request.headers.get("apikey") || "";
  const authorization = request.headers.get("authorization") || "";
  if (!apiKey.startsWith("sb_publishable_") || !authorization.startsWith("Bearer ")) {
    trace("credentials_rejected", { apikey_present: Boolean(apiKey), bearer_present: authorization.startsWith("Bearer ") });
    return json({ success: false, error: "نشست ورود یا کلید عمومی معتبر نیست." }, 401);
  }

  let form;
  try {
    form = await request.formData();
  } catch (error) {
    trace("form_parse_failed", { error: String(error?.message || error) });
    return json({ success: false, error: "اطلاعات فرم آپلود قابل خواندن نیست." }, 400);
  }

  const bucket = String(form.get("bucket") || "");
  const path = String(form.get("path") || "");
  const token = String(form.get("token") || "");
  const file = form.get("file");

  if (bucket !== ALLOWED_BUCKET ||
      !new RegExp("^" + UUID + "/" + UUID + "\\.(jpg|jpeg|png|webp)$", "i").test(path)) {
    return json({ success: false, error: "مسیر یا مخزن آپلود معتبر نیست." }, 400);
  }
  if (!token || token.length > 4096 || !file || typeof file.arrayBuffer !== "function" ||
      typeof file.size !== "number" || typeof file.type !== "string") {
    trace("file_validation_failed", {
      token_present: Boolean(token),
      file_present: Boolean(file),
      file_like: Boolean(file && typeof file.arrayBuffer === "function"),
    });
    return json({ success: false, error: "مجوز یا فایل تصویر کامل دریافت نشد." }, 400);
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    return json({ success: false, error: "فرمت تصویر پشتیبانی نمی‌شود یا حجم آن بیش از ۲۰ مگابایت است." }, 413);
  }

  trace("form_validated", { bucket, file_size: file.size, mime_type: file.type });
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const target = SUPABASE_URL + "/storage/v1/object/upload/sign/" +
    encodeURIComponent(bucket) + "/" + encodedPath + "?token=" + encodeURIComponent(token);

  let upstream;
  const upstreamController = new AbortController();
  const upstreamTimer = setTimeout(() => upstreamController.abort(), 120000);
  try {
    upstream = await fetch(target, {
      method: "PUT",
      headers: {
        apikey: apiKey,
        authorization,
        "x-upsert": "false",
        "content-type": file.type,
        "cache-control": "max-age=3600",
      },
      body: file,
      signal: upstreamController.signal,
    });
  } catch (error) {
    const message = String(error?.message || error);
    trace("storage_fetch_failed", { error: message });
    return json({
      success: false,
      error: "ارتباط سرور واسط با فضای ذخیره‌سازی برقرار نشد.",
      reason: /timeout|abort/i.test(message) ? "upstream_timeout" : "upstream_network_error",
    }, 502);
  } finally {
    clearTimeout(upstreamTimer);
  }

  trace("storage_response", { status: upstream.status, ok: upstream.ok });
  if (!upstream.ok) {
    const detail = (await upstream.text().catch(() => "")).slice(0, 300);
    trace("storage_rejected", { status: upstream.status, detail });
    return json({
      success: false,
      error: "فضای ذخیره‌سازی فایل را نپذیرفت (HTTP " + upstream.status + ").",
      detail,
    }, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502);
  }

  trace("upload_complete", { status: upstream.status });
  return json({ success: true, uploaded: true });
}
