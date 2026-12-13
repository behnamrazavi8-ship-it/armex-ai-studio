const $ = (selector) => document.querySelector(selector);
const labels = {
  tts: { title: "متن به گفتار", description: "تبدیل متن فارسی و دیگر زبان‌ها به صدای طبیعی" },
  music: { title: "تولید موسیقی", description: "ساخت موسیقی با توضیح متنی و مدل‌های موجود" },
  effects: { title: "افکت صوتی", description: "ساخت صداهای محیطی و افکت از توضیح متنی" },
  stt: { title: "گفتار به متن", description: "تبدیل فایل صوتی به متن، با بررسی پشتیبانی فارسی" },
};
const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 2 });
const safeText = (value) => String(value ?? "").slice(0, 1000);
function modelCard(model, task) {
  const card = document.createElement("article");
  card.className = "sound-model-card";
  const title = document.createElement("strong");
  title.textContent = model.name || model.id;
  const id = document.createElement("small");
  id.textContent = model.id;
  const description = document.createElement("p");
  description.textContent = safeText(model.description) || labels[task].description;
  const details = document.createElement("div");
  details.className = "sound-model-meta";
  const persian = document.createElement("span");
  persian.className = "tag" + (model.persian_support === "confirmed_by_catalog" ? "" : " soon");
  persian.textContent = model.persian_support === "confirmed_by_catalog"
    ? "زبان فارسی در کاتالوگ اعلام شده"
    : model.persian_support === "not_listed" ? "فارسی در کاتالوگ اعلام نشده" : "پشتیبانی فارسی نیازمند تأیید";
  details.append(persian);
  if (model.voices?.length) {
    const voices = document.createElement("span");
    voices.textContent = "صداها: " + model.voices.slice(0, 10).join("، ") + (model.voices.length > 10 ? " و موارد دیگر" : "");
    details.append(voices);
  }
  if (model.languages?.length) {
    const languages = document.createElement("span");
    languages.textContent = "زبان‌ها: " + model.languages.slice(0, 8).join("، ");
    details.append(languages);
  }
  card.append(title, id, description, details);
  return card;
}
export function initSoundStudio() {
  const root = $("#sound-studio");
  if (!root) return;
  const status = $("#sound-studio-status");
  const refresh = $("#sound-studio-refresh");
  const groups = {
    tts: $("#sound-models-tts"),
    music: $("#sound-models-music"),
    effects: $("#sound-models-effects"),
    stt: $("#sound-models-stt"),
  };
  let loading = false;
  const load = async () => {
    if (loading) return;
    loading = true;
    if (refresh) refresh.disabled = true;
    if (status) status.textContent = "در حال دریافت فهرست زندهٔ مدل‌های صوتی ژرف…";
    Object.values(groups).forEach((node) => { if (node) node.replaceChildren(); });
    try {
      const response = await fetch("/api/audio-catalog", { headers: { Accept: "application/json" }, cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || !result.tasks) throw new Error(result.error || "کاتالوگ صوتی دریافت نشد.");
      for (const [task, target] of Object.entries(groups)) {
        if (!target) continue;
        const models = Array.isArray(result.tasks[task]) ? result.tasks[task] : [];
        if (!models.length) {
          const empty = document.createElement("div");
          empty.className = "empty";
          empty.textContent = "مدل فعالی برای این قابلیت در کاتالوگ زنده پیدا نشد.";
          target.append(empty);
        } else {
          models.forEach((model) => target.append(modelCard(model, task)));
        }
      }
      if (status) {
        const valid = result.prices_valid_until ? new Date(result.prices_valid_until) : null;
        status.textContent = "کاتالوگ ژرف به‌روز شد · " + format(result.models.length) + " مدل صوتی · دریافت " + new Date(result.fetched_at).toLocaleString("fa-IR") +
          (valid && !Number.isNaN(valid.getTime()) ? " · اعتبار تعرفه تا " + valid.toLocaleString("fa-IR") : "");
      }
    } catch (error) {
      if (status) status.textContent = String(error?.message || "اتصال به کاتالوگ صوتی ناموفق بود؛ تعرفه یا مدل حدسی نمایش داده نمی‌شود.");
    } finally {
      loading = false;
      if (refresh) refresh.disabled = false;
    }
  };
  refresh?.addEventListener("click", () => { void load(); });
  void load();
}
