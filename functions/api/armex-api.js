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

  const apiKey = request.headers.get("apikey") || "";
  const authorization = request.headers.get("authorization") || "";
  // Only this exact fixed-video read is public; every other API action remains authenticated.
  const isPublicHeroVideoRequest =
    request.method === "GET" &&
    requestUrl.pathname === "/api/armex-api" &&
    requestUrl.searchParams.get("action") === "public_lokal_hero_video" &&
    [...requestUrl.searchParams.keys()].length === 1;
  if (!apiKey.startsWith("sb_publishable_") ||
      (!isPublicHeroVideoRequest && !authorization.startsWith("Bearer "))) {
    return json({ success: false, error: "نشست ورود یا کلید عمومی معتبر نیست." }, 401);
  }

  const headers = new Headers({
    apikey: apiKey,
    accept: "application/json",
  });
  if (authorization.startsWith("Bearer ")) headers.set("authorization", authorization);
  const contentType = request.headers.get("content-type");
  if (request.method === "POST" && contentType) headers.set("content-type", contentType);

  let upstream;
  try {
    upstream = await fetch(SUPABASE_URL + "/functions/v1/armex-api" + requestUrl.search, {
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
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  const upstreamType = upstream.headers.get("content-type");
  if (upstreamType) responseHeaders.set("content-type", upstreamType);
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
};

export const onRequestGet = handle;
export const onRequestPost = handle;
export const onRequestOptions = handle;
