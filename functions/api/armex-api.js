const SUPABASE_URL = "https://znendbwkmcldttugvwnr.supabase.co";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  },
});

const handle = async ({ request }) => {
  const requestUrl = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== requestUrl.origin) {
    return json({ success: false, error: "درخواست از مبدأ مجاز ارسال نشده است." }, 403);
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": requestUrl.origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "authorization, apikey, content-type",
        "cache-control": "no-store",
        "vary": "Origin",
      },
    });
  }

  if (request.method !== "GET" && request.method !== "POST") {
    return json({ success: false, error: "Method not allowed" }, 405);
  }

  const action = requestUrl.searchParams.get("action") || "";
  const videoId = requestUrl.searchParams.get("video_id") || "";
  const isPublicCuratedVideoRequest =
    request.method === "GET" &&
    requestUrl.pathname === "/api/armex-api" &&
    action === "public_lokal_dashboard_video" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(videoId) &&
    [...requestUrl.searchParams.keys()].every((key) => ["action", "video_id", "apikey"].includes(key));

  const apiKey = request.headers.get("apikey") || requestUrl.searchParams.get("apikey") || "";
  const authorization = request.headers.get("authorization") || "";
  if (!apiKey.startsWith("sb_publishable_") ||
      (!isPublicCuratedVideoRequest && !authorization.startsWith("Bearer "))) {
    return json({ success: false, error: "نشست ورود یا کلید عمومی معتبر نیست." }, 401);
  }

  const headers = new Headers({
    apikey: apiKey,
    accept: "application/json, video/mp4, */*",
  });
  if (authorization.startsWith("Bearer ")) headers.set("authorization", authorization);
  const contentType = request.headers.get("content-type");
  if (request.method === "POST" && contentType) headers.set("content-type", contentType);

  const upstreamUrl = new URL(SUPABASE_URL + "/functions/v1/armex-api");
  requestUrl.searchParams.forEach((value, key) => {
    if (key !== "apikey") upstreamUrl.searchParams.append(key, value);
  });

  // Buffer dedicated image uploads before proxying them upstream. Passing the
  // browser's live ReadableStream through two Cloudflare/Supabase hops can leave
  // mobile clients waiting before Supabase even receives the request. Image
  // uploads are capped at 20 MB, so a bounded buffer is predictable and safe.
  let upstreamBody = request.method === "POST" ? request.body : undefined;
  if (request.method === "POST" && action === "chat_media_upload") {
    const expectedBytes = Number(requestUrl.searchParams.get("size_bytes") || 0);
    const mimeType = (requestUrl.searchParams.get("mime_type") || "").toLowerCase();
    const maxImageBytes = 20 * 1024 * 1024;
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 ||
        expectedBytes > maxImageBytes || !["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
      return json({ success: false, error: "مشخصات یا حجم تصویر برای انتقال معتبر نیست." }, 400);
    }
    if (declaredLength > 0 && declaredLength !== expectedBytes) {
      return json({ success: false, error: "حجم تصویر با فایل انتخاب‌شده مطابقت ندارد." }, 413);
    }

    const reader = request.body?.getReader();
    if (!reader) return json({ success: false, error: "بدنه تصویر دریافت نشد؛ دوباره تلاش کن." }, 400);
    const chunks = [];
    let received = 0;
    let timedOut = false;
    let timer;
    try {
      const readBody = (async () => {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          received += part.value.byteLength;
          if (received > expectedBytes || received > maxImageBytes) {
            await reader.cancel();
            throw new Error("IMAGE_UPLOAD_TOO_LARGE");
          }
          chunks.push(part.value);
        }
      })();
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          void reader.cancel();
          reject(new Error("IMAGE_UPLOAD_BODY_TIMEOUT"));
        }, 60000);
      });
      await Promise.race([readBody, timeout]);
    } catch (error) {
      if (timedOut) {
        await reader.cancel().catch(() => {});
        return json({ success: false, error: "انتقال تصویر بیش از حد طول کشید؛ اتصال را بررسی و دوباره تلاش کن." }, 408);
      }
      if (error instanceof Error && error.message === "IMAGE_UPLOAD_TOO_LARGE") {
        return json({ success: false, error: "حجم داده ارسالی از حد مجاز بیشتر است." }, 413);
      }
      return json({ success: false, error: "دریافت تصویر کامل نشد؛ دوباره تلاش کن." }, 400);
    } finally {
      clearTimeout(timer);
      reader.releaseLock();
    }
    if (received !== expectedBytes) {
      return json({ success: false, error: "انتقال تصویر کامل نشد؛ دوباره تلاش کن." }, 400);
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    upstreamBody = bytes.buffer;
  }

  let upstream;
  try {
    upstream = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers,
      body: upstreamBody,
      redirect: "manual",
      signal: AbortSignal.timeout(85000),
    });
  } catch {
    return json({ success: false, error: "ارتباط سرور واسط با API برقرار نشد؛ دوباره تلاش کن." }, 502);
  }

  const responseHeaders = new Headers({
    "cache-control": upstream.headers.get("cache-control") || "no-store",
    "x-content-type-options": "nosniff",
  });
  for (const name of ["content-type", "location", "content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
};

export const onRequestGet = handle;
export const onRequestPost = handle;
export const onRequestOptions = handle;
