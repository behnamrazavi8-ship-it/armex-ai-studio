const clean = (value, limit) => String(value ?? "")
  .replace(/Bearer\\s+\\S+/gi, "[redacted]")
  .replace(/https?:\\/\\/\\S+/gi, "[url]")
  .replace(/[A-Za-z0-9+/]{80,}={0,2}/g, "[redacted]")
  .replace(/[\\r\\n\\t]+/g, " ")
  .replace(/\\s{2,}/g, " ")
  .trim()
  .slice(0, limit);

export function parseCloudflareErrorBody(bodyText) {
  let payload = null;
  try { payload = JSON.parse(String(bodyText || "")); } catch { /* non-JSON provider response */ }
  const firstError = Array.isArray(payload?.errors) ? payload.errors[0] : null;
  const rawCode = firstError?.code ?? payload?.code ?? "";
  const code = clean(rawCode, 40).replace(/[^A-Za-z0-9_-]/g, "");
  const rawMessage = firstError?.message ?? payload?.message ?? payload?.error?.message ?? "";
  return { code, message: clean(rawMessage, 180) };
}
