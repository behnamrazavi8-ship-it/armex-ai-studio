const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 0 });
const modelLabel = (model) => model.type === "i2v" ? "مدل تصویر به ویدئو" : "مدل متن به ویدئو";

function renderModel(model) {
  const section = document.createElement("section");
  section.className = "video-tariff-model";
  const heading = document.createElement("strong");
  heading.textContent = model.name || modelLabel(model);
  section.append(heading);
  const table = document.createElement("div");
  table.className = "video-tariff-rows";
  for (const quote of model.durations) {
    const row = document.createElement("div");
    row.className = "video-tariff-row";
    const duration = document.createElement("span");
    duration.textContent = format(quote.duration_seconds) + " ثانیه";
    const price = document.createElement("b");
    price.textContent = format(quote.price_toman) + " تومان";
    const details = document.createElement("small");
    details.textContent = quote.pricing_basis === "job"\n      ? "تعرفه ثابت هر ویدئو؛ مستقل از مدت · هزینه مدل " + format(quote.provider_cost_toman) + " + کارمزد ثابت " + format(quote.markup_toman)\n      : "هزینه مدل " + format(quote.provider_cost_toman) + " + کارمزد ثابت " + format(quote.markup_toman);
    const values = document.createElement("span");
    values.append(price, details);
    row.append(duration, values);
    table.append(row);
  }
  section.append(table);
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

async function loadVideoTariffs() {
  const targets = [...document.querySelectorAll("[data-video-tariff]")];
  const refresh = document.getElementById("refresh-video-tariffs");
  const validity = document.getElementById("video-tariff-validity");
  if (!targets.length) return;
  targets.forEach((target) => { target.textContent = "در حال دریافت تعرفهٔ روز ژرف…"; });
  if (refresh) refresh.disabled = true;
  try {
    const response = await fetch("/api/video-pricing", { headers: { Accept: "application/json" }, cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true || !Array.isArray(result.models)) {
      throw new Error(result.error || "تعرفهٔ زنده دریافت نشد.");
    }
    for (const target of targets) {
      const type = target.dataset.videoTariff;
      const models = result.models.filter((model) => model.type === type);
      target.replaceChildren();
      if (!models.length) {
        target.textContent = "فعلاً قیمت معتبر و قابل‌اعلامی برای این ابزار از ژرف دریافت نشد.";
        continue;
      }
      models.forEach((model) => target.append(renderModel(model)));
    }
    if (validity) {
      const validUntil = result.prices_valid_until ? new Date(result.prices_valid_until) : null;
      validity.textContent = validUntil && !Number.isNaN(validUntil.getTime())
        ? "آخرین دریافت: " + new Date(result.fetched_at).toLocaleString("fa-IR") + " · اعتبار اعلام‌شدهٔ کاتالوگ تا " + validUntil.toLocaleString("fa-IR") + ". قیمت نهایی پس از موفقیت تولید از کیف پول کسر می‌شود."
        : "آخرین دریافت: " + new Date(result.fetched_at).toLocaleString("fa-IR") + ". اعتبار زمانی مشخصی از کاتالوگ اعلام نشده است؛ قیمت هنگام ثبت درخواست دوباره بررسی می‌شود.";
    }
  } catch (error) {
    targets.forEach((target) => { target.textContent = String(error?.message || "دریافت تعرفه ناموفق بود؛ قیمت حدسی نمایش داده نمی‌شود."); });
    if (validity) validity.textContent = "برای جلوگیری از اعلام قیمت نادرست، تعرفه‌های ژرف تا دریافت پاسخ معتبر پنهان مانده‌اند.";
  } finally {
    if (refresh) refresh.disabled = false;
  }
}

document.getElementById("refresh-video-tariffs")?.addEventListener("click", () => { void loadVideoTariffs(); });
void loadVideoTariffs();
