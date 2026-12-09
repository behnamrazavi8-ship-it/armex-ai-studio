const $ = (selector) => document.querySelector(selector);
const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 6 });
const fill = (select, values, placeholder) => {
  if (!select) return;
  select.replaceChildren();
  if (!values.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = placeholder || "گزینه‌ای از کاتالوگ دریافت نشد";
    select.append(option);
    select.disabled = true;
    return;
  }
  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = String(value);
    option.textContent = String(value);
    select.append(option);
  });
  select.disabled = false;
};
const unique = (values) => [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];

export function initZharfVideoStudios() {
  let catalog = null;
  let loadPromise = null;
  const studios = {
    i2v: {
      model: "#zharf-i2v-model", duration: "#zharf-i2v-duration",
      ratio: "#zharf-i2v-ratio", resolution: "#zharf-i2v-resolution",
      price: "#zharf-i2v-price", image: "#zharf-i2v-image", imageName: "#zharf-i2v-image-name",
    },
    t2v: {
      model: "#zharf-t2v-model", duration: "#zharf-t2v-duration",
      ratio: "#zharf-t2v-ratio", resolution: "#zharf-t2v-resolution",
      price: "#zharf-t2v-price",
    },
  };
  const modelsFor = (type) => (catalog?.models || []).filter((model) => model.type === type);
  const renderPrice = (config, type) => {
    const model = modelsFor(type).find((item) => item.id === $(config.model)?.value);
    const duration = Number($(config.duration)?.value);
    const quote = model?.durations?.find((item) => Number(item.duration_seconds) === duration);
    const target = $(config.price);
    if (!target) return;
    if (!quote) {
      target.textContent = "برای این ترکیب، قیمت معتبر از کاتالوگ ژرف دریافت نشد؛ قیمت حدسی نمایش داده نمی‌شود.";
      return;
    }
    target.textContent = "قیمت نهایی این ویدئو: " + format(quote.price_toman) +
      " تومان · هزینهٔ مدل " + format(quote.provider_cost_toman) +
      " + مبلغ ثابت LOKAL " + format(quote.markup_toman) + " تومان";
  };
  const renderStudio = (config, type) => {
    const models = modelsFor(type);
    const modelSelect = $(config.model);
    const previousModel = modelSelect?.value;
    fill(modelSelect, models.map((model) => model.id), "مدل فعالی برای این ابزار در کاتالوگ نیست");
    if (modelSelect && models.length) {
      [...modelSelect.options].forEach((option, index) => {
        const model = models[index];
        option.textContent = model?.name ? model.name + " · " + model.id : option.value;
      });
      if (models.some((model) => model.id === previousModel)) modelSelect.value = previousModel;
    }
    const model = models.find((item) => item.id === modelSelect?.value) || models[0];
    const durationSelect = $(config.duration);
    const previousDuration = durationSelect?.value;
    fill(durationSelect, (model?.durations || []).map((item) => item.duration_seconds), "مدت پشتیبانی‌شده موجود نیست");
    if (durationSelect && model?.durations?.some((item) => String(item.duration_seconds) === previousDuration)) durationSelect.value = previousDuration;
    const ratioSelect = $(config.ratio);
    const previousRatio = ratioSelect?.value;
    fill(ratioSelect, unique(model?.aspect_ratios), "نسبت تصویر اعلام نشده");
    if (ratioSelect && [...ratioSelect.options].some((option) => option.value === previousRatio)) ratioSelect.value = previousRatio;
    const resolutionSelect = $(config.resolution);
    const previousResolution = resolutionSelect?.value;
    fill(resolutionSelect, unique(model?.resolutions), "وضوح اعلام نشده");
    if (resolutionSelect && [...resolutionSelect.options].some((option) => option.value === previousResolution)) resolutionSelect.value = previousResolution;
    renderPrice(config, type);
  };
  const loadCatalog = async () => {
    if (catalog) return catalog;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const response = await fetch("/api/video-pricing", {
        headers: { Accept: "application/json" }, cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || !Array.isArray(result.models)) {
        throw new Error(result.error || "کاتالوگ زندهٔ ژرف دریافت نشد.");
      }
      catalog = result;
      return result;
    })();
    try { return await loadPromise; } finally { loadPromise = null; }
  };
  const openStudio = async (type) => {
    const config = studios[type];
    if (!config || !$(config.model)) return;
    const price = $(config.price);
    if (price) price.textContent = "در حال دریافت مدل‌ها و تعرفهٔ زندهٔ ژرف…";
    try {
      await loadCatalog();
      renderStudio(config, type);
      const validity = catalog.prices_valid_until
        ? " اعتبار کاتالوگ تا " + new Date(catalog.prices_valid_until).toLocaleString("fa-IR") + "."
        : " زمان اعتبار قیمت از کاتالوگ اعلام نشده است.";
      if (price) price.textContent += validity;
    } catch (error) {
      if (price) price.textContent = String(error?.message || "دریافت تعرفه ناموفق بود؛ قیمت حدسی نمایش داده نمی‌شود.");
    }
  };
  Object.entries(studios).forEach(([type, config]) => {
    $(config.model)?.addEventListener("change", () => {
      if (catalog) renderStudio(config, type);
    });
    $(config.duration)?.addEventListener("change", () => {
      if (catalog) renderPrice(config, type);
    });
    if (config.image && config.imageName) {
      $(config.image)?.addEventListener("change", (event) => {
        const file = event.target.files?.[0];
        const target = $(config.imageName);
        if (target) target.textContent = file
          ? file.name + " · " + format(file.size / 1024) + " کیلوبایت"
          : "تصویر هنوز انتخاب نشده است.";
      });
    }
  });
  window.addEventListener("lokal:open-zharf-video-studio", (event) => {
    void openStudio(event.detail?.type === "i2v" ? "i2v" : "t2v");
  });
  // Public model catalog only: this never submits a paid provider generation.
  void loadCatalog().catch(() => {});
}
