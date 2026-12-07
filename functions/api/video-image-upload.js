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
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ success: false, error: "درخواست آپلود از مبدأ مجاز ارسال نشده است." }, 403);
  }

  const apiKey = request.headers.get("apikey") || "";
  if (!apiKey.startsWith("sb_publishable_")) {
    return json({ success: false, error: "کلید عمومی سرویس برای انتقال تصویر معتبر نیست." }, 401);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ success: false, error: "اطلاعات فرم آپلود قابل خواندن نیست." }, 400);
  }

  const bucket = String(form.get("bucket") || "");
  const path = String(form.get("path") || "");
  const token = String(form.get("token") || "");
  const file = form.get("file");

  if (bucket !== ALLOWED_BUCKET || !new RegExp("^" + UUID + "/" + UUID + "\\.(jpg|jpeg|png|webp)$", "i").test(path)) {
    return json({ success: false, error: "مسیر یا مخزن آپلود معتبر نیست." }, 400);
  }
  if (!token || token.length > 4096 || !(file instanceof File)) {
    return json({ success: false, error: "مجوز یا فایل تصویر کامل دریافت نشد." }, 400);
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    return json({ success: false, error: "فرمت تصویر پشتیبانی نمی‌شود یا حجم آن بیش از ۲۰ مگابایت است." }, 413);
  }

  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const target = SUPABASE_URL + "/storage/v1/object/upload/sign/" +
    encodeURIComponent(bucket) + "/" + encodedPath + "?token=" + encodeURIComponent(token);

  let upstream;
  try {
    upstream = await fetch(target, {
      method: "PUT",
      headers: {
        apikey: apiKey,
        "x-upsert": "false",
        "content-type": file.type,
      },
      body: file,
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    return json({ success: false, error: "ارتباط سرور Preview با فضای ذخیره‌سازی برقرار نشد؛ دوباره تلاش کن." }, 502);
  }

  if (!upstream.ok) {
    const detail = (await upstream.text().catch(() => "")).slice(0, 500);
    return json({
      success: false,
      error: "فضای ذخیره‌سازی فایل را نپذیرفت (HTTP " + upstream.status + ").",
      detail,
    }, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502);
  }

  return json({ success: true, uploaded: true });
}
