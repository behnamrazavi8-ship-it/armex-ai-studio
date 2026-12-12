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

  let upstream;
  try {
    upstream = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(70000),
    });
  } catch {
    return json({ success: false, error: "ارتباط سرور واسط با API برقرار نشد." }, 502);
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
