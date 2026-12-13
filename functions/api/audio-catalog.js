const CATALOG_URL = "https://platform.zharf.ai/v1/models";
const TASKS = ["tts", "stt", "music", "effects"];
const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null;
const rowsFrom = (payload) => {
  if (Array.isArray(payload)) return payload.map(object).filter(Boolean);
  const root = object(payload);
  const rows = Array.isArray(root?.data) ? root.data : Array.isArray(root?.models) ? root.models : [];
  return rows.map(object).filter(Boolean);
};
const strings = (value) => {
  if (Array.isArray(value)) return value.map((item) => typeof item === "string" ? item : String(item?.value ?? item?.name ?? "")).filter(Boolean);
  if (typeof value === "string") return [value];
  const row = object(value);
  for (const key of ["enum", "options", "values", "allowed_values"]) {
    if (Array.isArray(row?.[key])) return strings(row[key]);
  }
  return [];
};
const classify = (row) => {
  const id = String(row.id || "").toLowerCase();
  const operations = strings(row.operations).join(" ").toLowerCase();
  const input = strings(row.input_modalities || row.input).join(" ").toLowerCase();
  const output = strings(row.output_modalities || row.output).join(" ").toLowerCase();
  const text = [id, row.name, row.description, operations].filter(Boolean).join(" ").toLowerCase();
  const tasks = new Set();
  if (/text.?to.?speech|speech.?synthesis|tts|synthesize/.test(text) || (output.includes("audio") && input.includes("text") && /speech|voice/.test(text))) tasks.add("tts");
  if (/speech.?to.?text|transcri|automatic.?speech|\basr\b|whisper/.test(text) || (input.includes("audio") && output.includes("text") && !/music|effect/.test(text))) tasks.add("stt");
  if (/music.?generation|music.?gen|\bmusic\b/.test(text)) tasks.add("music");
  if (/sound.?effect|text.?to.?audio|audio.?generation|audio.?effect/.test(text)) tasks.add("effects");
  return [...tasks];
};
const safeModel = (row) => {
  const params = object(row.params) || {};
  const languages = strings(params.language || params.languages || row.languages);
  const voices = strings(params.voice || params.voices || row.voices);
  const operations = strings(row.operations);
  const tasks = classify(row).filter((task) => TASKS.includes(task));
  const persianKnown = languages.some((value) => /^(fa(?:[-_].*)?|fas|per|persian(?:\\s*\\(.*\\))?|farsi)$/i.test(value));
  const persianExcluded = languages.length > 0 && !persianKnown;
  return {
    id: String(row.id || ""),
    name: String(row.name || row.title || row.id || "مدل بدون نام"),
    description: String(row.description || ""),
    tasks,
    languages,
    voices,
    operations,
    params,
    pricing: object(row.pricing) || {},
    persian_support: persianKnown ? "confirmed_by_catalog" : persianExcluded ? "not_listed" : "unconfirmed",
  };
};
export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/audio-catalog") return new Response("Not found", { status: 404 });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(CATALOG_URL, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return Response.json({ success: false, error: "کاتالوگ صوتی ژرف در دسترس نیست." }, { status: 503, headers: { "Cache-Control": "no-store" } });
    const payload = await response.json();
    const root = object(payload);
    const models = rowsFrom(payload).map(safeModel).filter((model) => model.id && model.tasks.length);
    const grouped = Object.fromEntries(TASKS.map((task) => [task, models.filter((model) => model.tasks.includes(task))]));
    return Response.json({
      success: true,
      provider: "zharf",
      currency: "TOMAN",
      fetched_at: new Date().toISOString(),
      prices_valid_until: typeof root?.prices_valid_until === "string" ? root.prices_valid_until : null,
      models,
      tasks: grouped,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ success: false, error: error instanceof Error && error.name === "AbortError" ? "دریافت کاتالوگ صوتی ژرف بیش از حد طول کشید." : "دریافت کاتالوگ صوتی ژرف ناموفق بود." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  } finally {
    clearTimeout(timeout);
  }
}
