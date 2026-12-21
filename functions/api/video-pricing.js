import {
  buildPublicVideoCatalog,
  fetchZharfVideoCatalog,
} from "../../supabase/functions/_shared/zharf-video-catalog.js";

const unavailable = () => Response.json({
  success: false,
  error: "کاتالوگ یا اعتبار زمانی تعرفهٔ ویدئو قابل تأیید نیست؛ قیمت حدسی نمایش داده نمی‌شود.",
}, { status: 503, headers: { "Cache-Control": "no-store" } });

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/video-pricing") return new Response("Not found", { status: 404 });
  try {
    const catalog = await fetchZharfVideoCatalog({ timeoutMs: 10000 });
    const result = buildPublicVideoCatalog(catalog);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // Do not leak provider response bodies, API details, or raw catalog data to public clients.
    console.warn("Public Zharf video catalog unavailable", {
      code: error instanceof Error ? error.message : "unknown",
    });
    return unavailable();
  }
}
