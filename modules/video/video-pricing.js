const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 0 });
const ceilDecimalProduct = (value, multiplier) => {
  const match = String(value).trim().toLowerCase().match(/^([+]?)(\\d+)(?:\\.(\\d*))?(?:e([+-]?\\d+))?$/);
  if (!match || !Number.isSafeInteger(multiplier) || multiplier < 0) return null;
  let digits = BigInt(match[2] + (match[3] || ""));
  let scale = (match[3] || "").length - Number(match[4] || 0);
  if (scale < 0) { digits *= 10n ** BigInt(-scale); scale = 0; }
  const top = digits * BigInt(multiplier), bottom = 10n ** BigInt(scale);
  const result = (top + bottom - 1n) / bottom;
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
};
const modelLabel = (model) => model.type === "i2v" ? "مدل تصویر به ویدئو" : model.type === "v2v" ? "مدل ویدئو به ویدئو" : "مدل متن به ویدئو";

function appendDurationRows(container, prices) {
  for (const quote of prices) {
    const row = document.createElement("div");
    row.className = "video-tariff-row";
    const duration = document.createElement("span");
    duration.textContent = format(quote.duration_seconds) + " ثانیه";
    const price = document.createElement("b");
    price.textContent = format(quote.price_toman) + " تومان";
    const values = document.createElement("span");
    values.append(price);
    row.append(duration, values);
    container.append(row);
  }
}

function appendResolutionRates(section, model) {
  for (const rate of model.resolution_rates || []) {
    const prices = Array.isArray(rate.prices_by_duration) ? rate.prices_by_duration : [];
    if (!rate.resolution || !prices.length) continue;
    const details = document.createElement("details");
    details.className = "video-tariff-resolution";
    const summary = document.createElement("summary");
    const range = document.createElement("b");
    range.textContent = format(prices[0].price_toman) + " تا " + format(prices[prices.length - 1].price_toman) + " تومان";
    summary.append(document.createTextNode(rate.resolution + " · "), range,
      document.createTextNode(" · " + format(prices.length) + " مدت"));
    details.append(summary);
    const rows = document.createElement("div");
    rows.className = "video-tariff-rows";
    appendDurationRows(rows, prices);
    details.append(rows);
    section.append(details);
  }
}

function renderModel(model) {
  const section = document.createElement("section");
  section.className = "video-tariff-model";
  const heading = document.createElement("strong");
  heading.textContent = model.name || modelLabel(model);
  section.append(heading);
  if (Array.isArray(model.resolution_rates) && model.resolution_rates.length) {
    appendResolutionRates(section, model);
  } else {
    const table = document.createElement("div");
    table.className = "video-tariff-rows";
    appendDurationRows(table, Array.isArray(model.durations) ? model.durations : []);
    section.append(table);
  }
  const params = [];
  if (model.aspect_ratios?.length) params.push("نسبت تصویر: " + model.aspect_ratios.join("، "));
  if (model.resolutions?.length) params.push("وضوح: " + model.resolutions.join("، "));
  if (params.length) {
    const note = document.createElement("small");
    note.className = "video-tariff-params";
    note.textContent = params.join(" · ");
    section.append(note);
  }
  return section;
}

function renderV2VModel(model) {
  const section = document.createElement("section");
  section.className = "video-tariff-model";
  const heading = document.createElement("strong");
  heading.textContent = model.name || modelLabel(model);
  section.append(heading);
  appendResolutionRates(section, model);
  const audio = Array.isArray(model.audio_options) && model.audio_options.length
    ? "صدا: " + model.audio_options.map((value) => String(value) === "true" ? "با صدای تولیدشده" : "بدون صدای تولیدشده").join("، ")
    : "";
  if (audio) {
    const note = document.createElement("small");
    note.className = "video-tariff-params";
    note.textContent = audio;
    section.append(note);
  }
  return section;
}

async function loadVideoTariffs() {
  const targets = [...document.querySelectorAll("[data-video-tariff]")];
  const refresh = document.getElementById("refresh-video-tariffs");
  const validity = document.getElementById("video-tariff-validity");
  if (!targets.length) return;
  targets.forEach((target) => { target.textContent = "در حال دریافت تعرفه…"; });
  if (refresh) refresh.disabled = true;
  try {
    const response = await fetch("/api/video-pricing", { headers: { Accept: "application/json" }, cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true || !Array.isArray(result.models)) {
      throw new Error(result.error || "تعرفهٔ زنده دریافت نشد.");
    }
    const validUntil = result.prices_valid_until ? new Date(result.prices_valid_until) : null;
    const expiryKnown = validUntil && !Number.isNaN(validUntil.getTime());
    if (expiryKnown && validUntil.getTime() <= Date.now()) {
      targets.forEach((target) => {
        target.replaceChildren();
        target.textContent = "تعرفهٔ دریافتی منقضی شده است؛ تا دریافت قیمت تازه، این مدل قابل قیمت‌گذاری نیست.";
      });
      if (validity) validity.textContent = "اعتبار کاتالوگ ژرف در " + validUntil.toLocaleString("fa-IR") + " پایان یافته است. برای جلوگیری از نمایش قیمت قدیمی، همهٔ تعرفه‌ها پنهان شدند.";
      return;
    }
    for (const target of targets) {
      const type = target.dataset.videoTariff;
      const models = result.models.filter((model) => model.type === type);
      target.replaceChildren();
      if (!models.length) {
        target.textContent = "فعلاً قیمت معتبر و قابل‌اعلامی برای این ابزار از سامانه دریافت نشد.";
        continue;
      }
      models.forEach((model) => target.append(type === "v2v"
        ? renderV2VModel(model)
        : renderModel(model)));
    }
    if (validity) {
      validity.textContent = expiryKnown
        ? "آخرین دریافت: " + new Date(result.fetched_at).toLocaleString("fa-IR") + " · اعتبار اعلام‌شدهٔ کاتالوگ تا " + validUntil.toLocaleString("fa-IR") + ". قیمت نهایی هنگام ثبت درخواست دوباره بررسی می‌شود."
        : "آخرین دریافت: " + new Date(result.fetched_at).toLocaleString("fa-IR") + ". اعتبار زمانی مشخصی از کاتالوگ اعلام نشده است؛ قیمت هنگام ثبت درخواست دوباره بررسی می‌شود.";
    }
  } catch (error) {
    targets.forEach((target) => { target.textContent = String(error?.message || "دریافت تعرفه ناموفق بود؛ قیمت حدسی نمایش داده نمی‌شود."); });
    if (validity) validity.textContent = "برای جلوگیری از اعلام قیمت نادرست، تعرفه‌های سامانه تا دریافت پاسخ معتبر پنهان مانده‌اند.";
  } finally {
    if (refresh) refresh.disabled = false;
  }
}

document.getElementById("refresh-video-tariffs")?.addEventListener("click", () => { void loadVideoTariffs(); });
void loadVideoTariffs();
