const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 0 });
const labels = { tts:"متن به گفتار", music:"تولید موسیقی", effects:"افکت صوتی", stt:"گفتار به متن" };
function modelCard(model) {
  const section = document.createElement("section");
  section.className = "video-tariff-model";
  const heading = document.createElement("strong");
  heading.textContent = model.name || model.id;
  section.append(heading);
  const id = document.createElement("small");
  id.className = "video-tariff-params";
  id.textContent = model.id;
  section.append(id);
  const tariffs = Array.isArray(model.tariffs) ? model.tariffs : [];
  if (!tariffs.length) {
    const unknown = document.createElement("p");
    unknown.className = "video-tariff-params";
    unknown.textContent = "واحد قیمت‌گذاری این مدل در دادهٔ قابل‌خواندن کاتالوگ مشخص نیست؛ برای جلوگیری از اعلام مبلغ اشتباه، قیمت نمایش داده نمی‌شود.";
    section.append(unknown);
  } else {
    const rows = document.createElement("div");
    rows.className = "video-tariff-rows";
    tariffs.forEach((tariff) => {
      const row = document.createElement("div");
      row.className = "video-tariff-row";
      const unit = document.createElement("span");
      unit.textContent = tariff.unit_label;
      const priceWrap = document.createElement("span");
      const provider = document.createElement("b");
      provider.textContent = format(tariff.provider_price_toman) + " تومان";
      priceWrap.append(provider);
      if (Number.isFinite(Number(tariff.final_price_toman))) {
        const final = document.createElement("small");
        final.textContent = "با حاشیهٔ سود: " + format(tariff.final_price_toman) + " تومان";
        priceWrap.append(final);
      }
      row.append(unit, priceWrap);
      rows.append(row);
    });
    section.append(rows);
  }
  const note = document.createElement("small");
  note.className = "video-tariff-params";
  note.textContent = "حاشیهٔ سود LOKAL: ۱۰٬۰۰۰ تومان برای هر درخواست";
  section.append(note);
  if (Array.isArray(model.voices) && model.voices.length) {
    const voices = document.createElement("small");
    voices.className = "video-tariff-params";
    voices.textContent = "صداها: " + model.voices.slice(0, 8).join("، ");
    section.append(voices);
  }
  return section;
}
async function loadAudioTariffs() {
  const targets = [...document.querySelectorAll("[data-audio-tariff]")];
  const refresh = document.getElementById("refresh-audio-tariffs");
  const validity = document.getElementById("audio-tariff-validity");
  if (!targets.length) return;
  targets.forEach((target) => { target.textContent = "در حال دریافت تعرفهٔ زنده…"; });
  if (refresh) refresh.disabled = true;
  try {
    const response = await fetch("/api/audio-catalog", { headers: { Accept:"application/json" }, cache:"no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true || !result.tasks) throw new Error(result.error || "کاتالوگ صوتی ژرف دریافت نشد.");
    const validUntil = result.prices_valid_until ? new Date(result.prices_valid_until) : null;
    const expired = validUntil && !Number.isNaN(validUntil.getTime()) && validUntil.getTime() <= Date.now();
    for (const target of targets) {
      const task = target.dataset.audioTariff;
      target.replaceChildren();
      const models = Array.isArray(result.tasks[task]) ? result.tasks[task] : [];
      if (expired) {
        target.textContent = "اعتبار کاتالوگ قیمت پایان یافته است؛ تا دریافت تعرفهٔ تازه، قیمت نمایش داده نمی‌شود.";
      } else if (!models.length) {
        target.textContent = "مدل قیمت‌دار فعالی برای این بخش در کاتالوگ زنده پیدا نشد.";
      } else {
        models.forEach((model) => target.append(modelCard(model)));
      }
    }
    if (validity) validity.textContent = expired
      ? "تعرفهٔ دریافتی منقضی شده است؛ برای جلوگیری از نمایش قیمت قدیمی، قیمت‌ها پنهان شدند."
      : "آخرین دریافت کاتالوگ: " + new Date(result.fetched_at).toLocaleString("fa-IR") +
        (validUntil && !Number.isNaN(validUntil.getTime()) ? " · اعتبار قیمت تا " + validUntil.toLocaleString("fa-IR") : " · تاریخ انقضای قیمت از ژرف اعلام نشده است.") +
        " · هر ژرف معادل ۱٬۰۰۰ تومان است؛ حاشیهٔ سود ثابت LOKAL برای هر درخواست ۱۰٬۰۰۰ تومان است.";
  } catch (error) {
    targets.forEach((target) => { target.textContent = String(error?.message || "دریافت تعرفه ناموفق بود؛ قیمت حدسی نمایش داده نمی‌شود."); });
    if (validity) validity.textContent = "تعرفه‌ها تا دریافت پاسخ معتبر ژرف پنهان می‌مانند.";
  } finally {
    if (refresh) refresh.disabled = false;
  }
}
document.getElementById("refresh-audio-tariffs")?.addEventListener("click", () => { void loadAudioTariffs(); });
void loadAudioTariffs();
