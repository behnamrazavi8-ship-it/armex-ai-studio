import { createSupabaseContext } from "npm:@supabase/server@1";

const json = (body: Record<string, unknown>, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
const fail = (error: string, status: number, cors: HeadersInit) => json({ success: false, error }, status, cors);

const corsFor = (origin: string | null): Record<string, string> => {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") || "https://lokal-ai.net,https://www.lokal-ai.net")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const allowed = [...new Set([...configured, "https://lokal-ai.net", "https://www.lokal-ai.net",
    "https://preview.lokal-ai.net", "https://feat-lokal-popcorn-visual-on.armex-ai-studio.pages.dev"] )];
  const accepted = (() => {
    if (!origin) return "";
    if (allowed.includes(origin)) return origin;
    try {
      const parsed = new URL(origin);
      const hostname = parsed.hostname.toLowerCase();
      const cloudflarePreview = parsed.protocol === "https:" &&
        (hostname === "armex-ai-studio.pages.dev" || hostname.endsWith(".armex-ai-studio.pages.dev"));
      return cloudflarePreview ? origin : "";
    } catch {
      return "";
    }
  })();
  return {
    ...(accepted ? { "Access-Control-Allow-Origin": accepted } : {}),
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
};

const handle = async (request: Request): Promise<Response> => {
  const origin = request.headers.get("Origin");
  const cors = corsFor(origin);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return fail("Method not allowed", 405, cors);
  if (origin && !cors["Access-Control-Allow-Origin"]) return fail("Origin not allowed", 403, cors);

  const { data: context, error: authError } = await createSupabaseContext(request, { auth: "user" });
  const userId = context?.userClaims?.id;
  if (authError || !userId) return fail(authError?.message || "Invalid or expired session", authError?.status || 401, cors);

  // Retired legacy GPT-4o-mini endpoint. Its former multimodal path used referenceImages.map((url) => ...).
  return fail("مسیر قدیمی GPT-4o-mini بازنشسته شده است؛ از مدل تجاری ژرف در Prompt Lab استفاده کن.", 410, cors);
};

Deno.serve(handle);
