const CATALOG_URL = "https://platform.zharf.ai/v1/models";
const TASKS = ["tts", "stt", "music", "effects"];
const ZHARF_TO_TOMAN = 1000;
const REQUEST_MARKUP_TOMAN = 10000;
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
  const speechModel = /text.?to.?speech|speech.?synthesis|\btts\b|synthesize|seed.?audio/.test(text) ||
    (output.includes("audio") && input.includes("text") && /speech|voice/.test(text));
  const effectModel = /sound.?effect|text.?to.?audio|audio.?effect|mmaudio/.test(text);
  const voiceChanger = /voice.?changer/.test(text);
  if (speechModel) tasks.add("tts");
  if (/speech.?to.?text|transcri|automatic.?speech|\bstt\b|\basr\b|whisper|parakeet/.test(text)) tasks.add("stt");
  if (/music.?generation|music.?gen|\bmusic\b/.test(text) && !effectModel && !voiceChanger && !speechModel) tasks.add("music");
  if (effectModel || (/audio.?generation/.test(text) && !voiceChanger && !speechModel && !/\bmusic\b/.test(text))) tasks.add("effects");
  return [...tasks];
};
const decimalProductCeil = (value, multiplier) => {
  const match = String(value ?? "").trim().toLowerCase().match(/^([+]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);
  if (!match || !Number.isSafeInteger(multiplier) || multiplier < 0) return null;
  let digits = BigInt(match[2] + (match[3] || ""));
  let scale = (match[3] || "").length - Number(match[4] || 0);
  if (scale < 0) { digits *= 10n ** BigInt(-scale); scale = 0; }
  const top = digits * BigInt(multiplier), bottom = 10n ** BigInt(scale);
  const result = (top + bottom - 1n) / bottom;
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
};
const numericPrice = (value) => {
  const row = object(value);
  const raw = row ? row.amount ?? row.value ?? row.price ?? row.rate : value;
  if (raw === null || raw === undefined || raw === "") return null;
  const number = Number(raw);
  return Number.isFinite(number) && number >= 0 ? number : null;
};
const buildTariffs = (pricing) => {
  const rows = [];
  const byDuration = object(pricing.media_price_by_duration);
  if (byDuration) {
    for (const [durationKey, raw] of Object.entries(byDuration)) {
      const duration = Number(String(durationKey).replace(/s$/i, ""));
      const amount = numericPrice(raw);
      const base = amount === null ? null : decimalProductCeil(amount, ZHARF_TO_TOMAN);
      if (Number.isInteger(duration) && duration > 0 && base !== null) {
        rows.push({ unit_label: "هر قطعه · " + duration + " ثانیه", provider_price_toman: base,
          final_price_toman: base + REQUEST_MARKUP_TOMAN, pricing_basis: "per_generation" });
      }
    }
  }
  const unit = String(pricing.media_unit ?? pricing.billing_unit ?? pricing.unit ?? pricing.price_unit ?? "").toLowerCase();
  const perUnit = numericPrice(pricing.per_unit ?? pricing.rate ?? pricing.unit_price);
  const aliases = [
    ["per_1000_characters", "هر ۱۰۰۰ نویسه", 1, "per_1000_characters"],
    ["per_1k_characters", "هر ۱۰۰۰ نویسه", 1, "per_1000_characters"],
    ["per_1k_chars", "هر ۱۰۰۰ نویسه", 1, "per_1000_characters"],
    ["per_thousand_characters", "هر ۱۰۰۰ نویسه", 1, "per_1000_characters"],
    ["per_minute", "هر دقیقهٔ صوت", 1, "per_minute"],
    ["per_audio_minute", "هر دقیقهٔ صوت", 1, "per_minute"],
    ["per_second", "هر ثانیهٔ خروجی", 1, "per_second"],
    ["per_audio_second", "هر ثانیهٔ خروجی", 1, "per_second"],
    ["per_track", "هر قطعه", 1, "per_generation"],
    ["per_job", "هر درخواست", 1, "per_generation"],
    ["per_generation", "هر درخواست", 1, "per_generation"],
  ];
  for (const [key, label, multiplier, basis] of aliases) {
    const amount = numericPrice(pricing[key]);
    const base = amount === null ? null : decimalProductCeil(amount, ZHARF_TO_TOMAN * multiplier);
    if (base !== null) rows.push({ unit_label: label, provider_price_toman: base,
      ...(basis === "per_generation" ? { final_price_toman: base + REQUEST_MARKUP_TOMAN } : {}),
      pricing_basis: basis });
  }
  if (!rows.length && perUnit !== null) {
    let label = "", scale = 1, basis = "";
    if (/1k|1000|thousand/.test(unit) && /char|character|text/.test(unit)) {
      label = "هر ۱۰۰۰ نویسه"; basis = "per_1000_characters";
    } else if (/char|character/.test(unit)) {
      label = "هر ۱۰۰۰ نویسه"; scale = 1000; basis = "per_1000_characters";
    } else if (/minute|min/.test(unit)) {
      label = "هر دقیقهٔ صوت"; basis = "per_minute";
    } else if (/second|sec/.test(unit)) {
      label = "هر ثانیهٔ خروجی"; basis = "per_second";
    } else if (/track|piece|job|generation|request/.test(unit)) {
      label = "هر درخواست/قطعه"; basis = "per_generation";
    }
    const base = label ? decimalProductCeil(perUnit, ZHARF_TO_TOMAN * scale) : null;
    if (base !== null) rows.push({ unit_label: label, provider_price_toman: base,
      ...(basis === "per_generation" ? { final_price_toman: base + REQUEST_MARKUP_TOMAN } : {}),
      pricing_basis: basis });
  }
  const seen = new Set();
  return rows.filter((row) => {
    const key = [row.unit_label, row.provider_price_toman, row.final_price_toman ?? ""].join("|");
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, 30);
};
const safeModel = (row) => {
  const params = object(row.params) || {};
  const languages = strings(params.language || params.languages || row.languages);
  const voiceSource = params.voice || params.voices || row.voices;
  const voices = strings(voiceSource);
  const voiceItems = Array.isArray(voiceSource) ? voiceSource : Array.isArray(object(voiceSource)?.enum) ? object(voiceSource).enum : [];
  const voiceDetails = voiceItems.filter((item) => object(item)).map((item) => ({
    name: String(item.name || item.value || item.id || ""),
    gender: String(item.gender || ""),
    accent: String(item.accent || item.dialect || ""),
    language: String(item.language || ""),
    description: String(item.description || ""),
  })).filter((item) => item.name);
  const operations = strings(row.operations);
  const tasks = classify(row).filter((task) => TASKS.includes(task));
  const persianKnown = languages.some((value) => /^(fa(?:[-_].*)?|fas|per|persian(?:\s*\(.*\))?|farsi)$/i.test(value));
  const persianExcluded = languages.length > 0 && !persianKnown;
  return {
    id: String(row.id || ""),
    name: String(row.name || row.title || row.id || "مدل بدون نام"),
    description: String(row.description || ""),
    tasks,
    languages,
    voices,
    voice_details: voiceDetails,
    operations,
    params,
    pricing: object(row.pricing) || {},
    tariffs: buildTariffs(object(row.pricing) || {}),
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
      pricing_currency: "ZHARF_CREDIT",
      zharf_to_toman: ZHARF_TO_TOMAN,
      request_markup_toman: REQUEST_MARKUP_TOMAN,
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
