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

  trace("request_received", {
    method: request.method,
    origin_ok: true,
    content_length: request.headers.get("content-length") || null,
  });
  const apiKey = request.headers.get("apikey") || "";
  const authorization = request.headers.get("authorization") || "";
  if (!apiKey.startsWith("sb_publishable_") || !authorization.startsWith("Bearer ")) {
    trace("credentials_rejected", {
      apikey_present: Boolean(apiKey),
      bearer_present: authorization.startsWith("Bearer "),
    });
    return json({ success: false, error: "نشست ورود یا کلید عمومی معتبر نیست." }, 401);
  }

  const bucket = request.headers.get("x-lokal-upload-bucket") || "";
  const path = request.headers.get("x-lokal-upload-path") || "";
  const token = request.headers.get("x-lokal-upload-token") || "";
  const declaredSize = Number(request.headers.get("x-lokal-upload-size"));
  const mimeType = request.headers.get("content-type") || "";
  const contentLength = Number(request.headers.get("content-length") || 0);

  if (bucket !== ALLOWED_BUCKET ||
      !new RegExp("^" + UUID + "/" + UUID + "\\.(jpg|jpeg|png|webp)$", "i").test(path)) {
    trace("path_validation_failed", { bucket_ok: bucket === ALLOWED_BUCKET });
    return json({ success: false, error: "مسیر یا مخزن آپلود معتبر نیست." }, 400);
  }
  if (!token || token.length > 4096 || !request.body ||
      !Number.isSafeInteger(declaredSize) || declaredSize <= 0 ||
      declaredSize > MAX_IMAGE_BYTES ||
      (contentLength > 0 && contentLength !== declaredSize)) {
    trace("request_validation_failed", {
      token_present: Boolean(token),
      body_present: Boolean(request.body),
      declared_size: Number.isFinite(declaredSize) ? declaredSize : null,
      content_length: contentLength || null,
    });
    return json({ success: false, error: "مجوز یا فایل تصویر کامل دریافت نشد." }, 400);
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    trace("mime_rejected", { mime_type: mimeType });
    return json({ success: false, error: "فرمت تصویر پشتیبانی نمی‌شود." }, 415);
  }

  trace("stream_validated", { bucket, file_size: declaredSize, mime_type: mimeType });
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const target = SUPABASE_URL + "/storage/v1/object/upload/sign/" +
    encodeURIComponent(bucket) + "/" + encodedPath + "?token=" + encodeURIComponent(token);

  let upstream;
  const upstreamController = new AbortController();
  const upstreamTimer = setTimeout(() => upstreamController.abort(), 300000);
  try {
    upstream = await fetch(target, {
      method: "PUT",
      headers: {
        apikey: apiKey,
        authorization,
        "x-upsert": "false",
        "content-type": mimeType,
        "content-length": String(declaredSize),
        "cache-control": "max-age=3600",
      },
      body: request.body,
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
