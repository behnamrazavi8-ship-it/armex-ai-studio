import { mountZharfVideoOutput } from "./zharf-download-reveal.js";
const $ = (selector) => document.querySelector(selector);
const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 0 });
const fill = (select, values, placeholder) => {
  if (!select) return;
  select.replaceChildren();
  if (!values.length) {
    const option = document.createElement("option"); option.value = ""; option.textContent = placeholder;
    select.append(option); select.disabled = true; return;
  }
  values.forEach((value) => { const option = document.createElement("option"); option.value = String(value); option.textContent = String(value); select.append(option); });
  select.disabled = false;
};
const unique = (values) => [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];

export function initZharfVideoStudios({ supabase, callArmexApi, loadWalletBalance }) {
  let catalog = null;
  let loadPromise = null;
  const activePolls = new Set();
  const studios = {
    i2v: { model:"#zharf-i2v-model",duration:"#zharf-i2v-duration",ratio:"#zharf-i2v-ratio",resolution:"#zharf-i2v-resolution",price:"#zharf-i2v-price",image:"#zharf-i2v-image",imageName:"#zharf-i2v-image-name",prompt:"#zharf-i2v-prompt",button:"#zharf-i2v-generate",status:"#zharf-i2v-status",output:"#zharf-i2v-output" },
    t2v: { model:"#zharf-t2v-model",duration:"#zharf-t2v-duration",ratio:"#zharf-t2v-ratio",resolution:"#zharf-t2v-resolution",price:"#zharf-t2v-price",prompt:"#zharf-t2v-prompt",button:"#zharf-t2v-generate",status:"#zharf-t2v-status",progress:"#zharf-t2v-progress",output:"#zharf-t2v-output" },
  };
  const modelsFor = (type) => (catalog?.models || []).filter((model) => model.type === type);
  const setStatus = (config, message, error = false) => {
    const target = $(config.status);
    if (!target) return;
    target.textContent = message;
    target.classList.toggle("error", error);
  };
  const generationStages = [
    { id:"provider_check", label:"ارسال و ثبت درخواست در ژرف" },
    { id:"provider_processing", label:"تولید فریم‌ها و ساخت ویدئو توسط ژرف" },
    { id:"provider_ready", label:"تولید کامل؛ آماده‌سازی خروجی ژرف" },
    { id:"downloading", label:"انتقال فایل خروجی از ژرف به LOKAL" },
    { id:"saving", label:"ذخیره و اعتبارسنجی فایل در فضای خصوصی" },
    { id:"finalizing", label:"نهایی‌سازی و آماده‌سازی نمایش ویدئو" },
  ];
  const renderGenerationProgress = (config, stage, status, detail = "") => {
    if (config !== studios.t2v) return;
    const panel = $(config.progress);
    if (!panel) return;
    panel.hidden = false;
    const stepsTarget = panel.querySelector("[data-zharf-progress-steps]");
    const title = panel.querySelector("[data-zharf-progress-title]");
    const description = panel.querySelector("[data-zharf-progress-detail]");
    const failed = ["failed", "canceled", "expired"].includes(status);
    const complete = ["completed", "billing_review"].includes(status);
    const activeStage = generationStages.some((item) => item.id === stage)
      ? stage
      : status === "processing" ? "provider_processing" : "provider_check";
    const activeIndex = complete ? generationStages.length - 1 : Math.max(0, generationStages.findIndex((item) => item.id === activeStage));
    if (title) title.textContent = failed ? "فرایند ساخت ویدئو متوقف شد" : complete ? "ویدئو آماده شد" : "روند ساخت ویدئو در ژرف";
    if (description) description.textContent = detail || (failed ? "وضعیت نهایی درخواست را بررسی کن." : complete ? "فایل ویدئو آمادهٔ نمایش است." : generationStages[activeIndex].label);
    if (!stepsTarget) return;
    if (stepsTarget.dataset.initialized !== "true") {
      stepsTarget.replaceChildren();
      generationStages.forEach((item, index) => {
        const step = document.createElement("li");
        step.className = "zharf-progress-step";
        step.dataset.stage = item.id;
        const marker = document.createElement("span");
        marker.className = "zharf-progress-marker";
        marker.setAttribute("aria-hidden", "true");
        marker.textContent = String(index + 1).toLocaleString("fa-IR");
        const label = document.createElement("span");
        label.className = "zharf-progress-label";
        label.textContent = item.label;
        step.append(marker, label);
        stepsTarget.append(step);
      });
      stepsTarget.dataset.initialized = "true";
    }
    [...stepsTarget.children].forEach((step, index) => {
      const isDone = complete || (!failed && index < activeIndex);
      const isActive = !complete && !failed && index === activeIndex;
      step.classList.toggle("is-complete", isDone);
      step.classList.toggle("is-active", isActive);
      step.classList.toggle("is-failed", failed && index === activeIndex);
      const marker = step.querySelector(".zharf-progress-marker");
      if (marker) marker.textContent = isDone ? "✓" : String(index + 1).toLocaleString("fa-IR");
    });
    panel.classList.toggle("is-complete", complete);
    panel.classList.toggle("is-failed", failed);
  };
  const renderPrice = (config, type) => {
    const model = modelsFor(type).find((item) => item.id === $(config.model)?.value);
    const duration = Number($(config.duration)?.value);
    const quote = model?.durations?.find((item) => Number(item.duration_seconds) === duration);
    const target = $(config.price);
    if (!target) return;
    if (!quote) { target.textContent = "برای این ترکیب قیمت معتبر دریافت نشد؛ تولید غیرفعال است."; return; }
    target.textContent = "قیمت نهایی LOKAL: " + format(quote.price_toman) + " تومان";
  };
  const renderStudio = (config, type) => {
    const models = modelsFor(type);
    const modelSelect = $(config.model);
    const previousModel = modelSelect?.value;
    fill(modelSelect, models.map((model) => model.id), "مدل فعالی برای این ابزار در کاتالوگ نیست");
    if (modelSelect && models.length) {
      [...modelSelect.options].forEach((option, index) => { option.textContent = models[index]?.name ? models[index].name + " · " + models[index].id : option.value; });
      if (models.some((model) => model.id === previousModel)) modelSelect.value = previousModel;
    }
    const model = models.find((item) => item.id === modelSelect?.value) || models[0];
    const durationSelect = $(config.duration), previousDuration = durationSelect?.value;
    fill(durationSelect, (model?.durations || []).map((item) => item.duration_seconds), "مدت پشتیبانی‌شده موجود نیست");
    if (durationSelect && model?.durations?.some((item) => String(item.duration_seconds) === previousDuration)) durationSelect.value = previousDuration;
    const ratioSelect = $(config.ratio), previousRatio = ratioSelect?.value;
    fill(ratioSelect, unique(model?.aspect_ratios), "نسبت تصویر اعلام نشده");
    if (ratioSelect && [...ratioSelect.options].some((option) => option.value === previousRatio)) ratioSelect.value = previousRatio;
    const resolutionSelect = $(config.resolution), previousResolution = resolutionSelect?.value;
    fill(resolutionSelect, unique(model?.resolutions), "وضوح اعلام نشده");
    if (resolutionSelect && [...resolutionSelect.options].some((option) => option.value === previousResolution)) resolutionSelect.value = previousResolution;
    renderPrice(config, type);
    const button = $(config.button);
    if (button) button.disabled = !model || !model.durations?.length;
  };
  const loadCatalog = async () => {
    if (catalog) return catalog;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const response = await fetch("/api/video-pricing", { headers: { Accept:"application/json" }, cache:"no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || !Array.isArray(result.models)) throw new Error(result.error || "کاتالوگ زندهٔ ژرف دریافت نشد.");
      catalog = result; return result;
    })();
    try { return await loadPromise; } finally { loadPromise = null; }
  };
  const currentSession = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("برای ساخت ویدئو ابتدا وارد حساب کاربری شو.");
    return session;
  };
  const uploadI2VImage = async (session, file) => {
    if (!file || !["image/jpeg","image/png","image/webp"].includes(file.type) || file.size <= 0 || file.size > 10 * 1024 * 1024) {
      throw new Error("تصویر باید JPG، PNG یا WebP و حداکثر ۱۰ مگابایت باشد.");
    }
    const conversation = await callArmexApi(session, "", { action:"create_conversation", title:"ساخت ویدئو با ژرف" });
    if (!conversation.success || !conversation.conversation?.id) throw new Error(conversation.error || "ایجاد فضای خصوصی تصویر ناموفق بود.");
    const reservation = await callArmexApi(session, "", {
      action:"create_media_upload", conversation_id:conversation.conversation.id,
      filename:file.name, mime_type:file.type, size_bytes:file.size,
    });
    if (!reservation.success || !reservation.attachment_id || !reservation.path || !reservation.token || !reservation.bucket) {
      throw new Error(reservation.error || "مجوز آپلود امن تصویر دریافت نشد.");
    }
    const response = await fetch("/api/video-image-upload", {
      method:"POST",
      headers:{
        apikey:supabase.supabaseKey, authorization:"Bearer "+session.access_token,
        "x-lokal-upload-bucket":reservation.bucket,"x-lokal-upload-path":reservation.path,
        "x-lokal-upload-token":reservation.token,"x-lokal-upload-size":String(file.size),
        "content-type":file.type,
      },
      body:file,cache:"no-store",
    });
    const uploaded = await response.json().catch(() => ({}));
    if (!response.ok || uploaded.success !== true || uploaded.uploaded !== true) throw new Error(uploaded.error || "آپلود تصویر ناموفق بود.");
    const finalized = await callArmexApi(session, "", { action:"complete_media_upload", attachment_id:reservation.attachment_id });
    if (!finalized.success || finalized.attachment?.status !== "ready") throw new Error(finalized.error || "تأیید تصویر آپلودشده ناموفق بود.");
    return reservation.attachment_id;
  };
  const showOutput = (config, job) => {
    const target = $(config.output);
    if (!target || !job.video_url) return;
    mountZharfVideoOutput(target, job.video_url, {
      filename: config === studios.i2v ? "lokal-ai-zharf-i2v" : "lokal-ai-zharf-t2v",
      onStatus: (message, error = false) => setStatus(config, message, error),
    });
  };
  const poll = async (config, jobId, session, type) => {
    const pollKey = type + ":" + jobId;
    if (activePolls.has(pollKey)) return;
    activePolls.add(pollKey);
    const labels = {
      processing:"ژرف در حال ساخت ویدئو است؛ وضعیت هر ۸ ثانیه بررسی می‌شود…",
      submission_unknown:"در حال بررسی ثبت یا لغو همان درخواست ژرف؛ رزرو اولیه حفظ شده است…",
      completed:"ویدئو آماده و در فضای خصوصی LOKAL ذخیره شد.",
      failed:"ساخت ویدئو ناموفق شد.",
      canceled:"درخواست لغو شد.",
      expired:"درخواست منقضی شد.",
      billing_review:"ویدئو ساخته شد اما تسویه نیازمند بررسی پشتیبانی است.",
    };
    const progressLabels = {
      provider_check:"مرحله ۱ از ۵ · بررسی وضعیت موتور ژرف",
      provider_processing:"مرحله ۲ از ۵ · موتور ژرف در حال تولید فریم‌های ویدئو",
      provider_ready:"مرحله ۳ از ۵ · تولید تمام شده؛ دریافت فایل MP4 آغاز می‌شود",
      downloading:"مرحله ۴ از ۵ · در حال دریافت فایل ویدئو از ژرف",
      saving:"مرحله ۵ از ۵ · در حال ذخیره و اعتبارسنجی فایل در فضای خصوصی LOKAL",
      finalizing:"مرحله نهایی · ثبت نتیجه و نهایی‌سازی هزینه",
      completed:"ویدئو آماده و در فضای خصوصی LOKAL ذخیره شد.",
    };
    let completedWithoutUrlAttempts = 0;
    try {
      while (true) {
        try {
          const result = await callArmexApi(session, "?action=zharf_video_status&job_id="+encodeURIComponent(jobId));
          if (!result.success || !result.job) throw new Error(result.error || "وضعیت ویدئو دریافت نشد.");
          const job = result.job;
          const mismatch = job.error_code === "provider_cost_exceeds_accepted_quote";
          const refundTerminal = ["failed", "canceled", "expired"].includes(job.status);
          const refundConfirmed = job.refunded === true;
          const stageMessage = progressLabels[job.progress_stage] || labels[job.status] || "وضعیت: "+String(job.status || "نامشخص");
          const statusMessage = refundTerminal
            ? refundConfirmed
              ? (job.status === "canceled" ? "درخواست لغو شد؛ بازگشت اعتبار در کیف پول تأیید شد." : "ساخت ویدئو ناموفق بود؛ بازگشت اعتبار در کیف پول تأیید شد.")
              : "درخواست به وضعیت نهایی رسید، اما بازگشت اعتبار هنوز تأیید نشده است؛ رزرو حفظ شده و بررسی ادامه دارد."
            : stageMessage + (job.error_code ? " · "+job.error_code : "");
          if (type === "t2v") {
            renderGenerationProgress(config, job.progress_stage, job.status, mismatch
              ? "مبلغ نهایی با رزرو تأییدشده تطابق ندارد؛ برداشت اضافه انجام نمی‌شود. مبلغ رزروشدهٔ LOKAL: " + format(job.reserved_toman || 0) + " تومان."
              : statusMessage);
            setStatus(config, mismatch ? "درخواست به‌دلیل اختلاف مبلغ در حال پیگیری است؛ رزرو اولیه حفظ شده است." : "", refundTerminal && !refundConfirmed);
          } else {
            setStatus(config, mismatch
              ? "مبلغ نهایی با رزرو تأییدشده تطابق ندارد؛ درخواست لغو شده/در حال پیگیری است. مبلغ رزروشدهٔ LOKAL: " + format(job.reserved_toman || 0) + " تومان. برداشت اضافه انجام نمی‌شود."
              : statusMessage, refundTerminal && !refundConfirmed);
          }
          if (job.status === "completed" || job.status === "billing_review") {
            if (job.video_url) {
              showOutput(config, job);
              completedWithoutUrlAttempts = 0;
            } else {
              completedWithoutUrlAttempts++;
              setStatus(config, "ویدئو در سرور تکمیل شده؛ در حال دریافت پیوند امن پخش ("+completedWithoutUrlAttempts+"/6)…");
              if (completedWithoutUrlAttempts < 6) {
                await new Promise((resolve) => setTimeout(resolve, 5000));
                continue;
              }
              setStatus(config, "ویدئو تکمیل شده اما پیوند پخش صادر نشد؛ نتیجه محفوظ است و می‌توانی دوباره استودیو را باز کنی.", true);
            }
          }
          if ((job.status === "completed" && Boolean(job.video_url)) || job.status === "billing_review" || (refundTerminal && refundConfirmed)) {
            const button = $(config.button); if (button) button.disabled = false;
            await loadWalletBalance?.(session);
            return;
          }
        } catch (error) {
          const errorMessage = String(error?.message || "بررسی وضعیت ناموفق بود؛ رزرو اعتبار حفظ شده است.");
          if (type === "t2v") {
            const panel = $(config.progress);
            const detail = panel?.querySelector("[data-zharf-progress-detail]");
            if (panel) panel.hidden = false;
            if (detail) detail.textContent = errorMessage + " · رزرو اعتبار حفظ شده است.";
            setStatus(config, "", true);
          } else setStatus(config, errorMessage, true);
        }
        await new Promise((resolve) => setTimeout(resolve, 8000));
      }
    } finally {
      activePolls.delete(pollKey);
    }
  };
  const submit = async (type) => {
    const config = studios[type], button = $(config.button);
    if (!config || !button || button.disabled) return;
    button.disabled = true;
    if (type === "t2v") renderGenerationProgress(config, "provider_check", "processing", "در حال بررسی حساب و آماده‌سازی درخواست امن برای ژرف…");
    setStatus(config, type === "t2v" ? "" : "در حال بررسی حساب و آماده‌سازی درخواست امن…");
    let session = null;
    try {
      session = await currentSession();
      await loadCatalog();
      const model = modelsFor(type).find((item) => item.id === $(config.model)?.value);
      if (!model) throw new Error("مدل انتخاب‌شده دیگر در کاتالوگ ژرف موجود نیست.");
      const prompt = String($(config.prompt)?.value || "").trim();
      if (!prompt || prompt.length > 1800) throw new Error("توضیح ویدئو باید بین ۱ تا ۱۸۰۰ نویسه باشد.");
      const duration = Number($(config.duration)?.value);
      const ratio = String($(config.ratio)?.value || "");
      const resolution = String($(config.resolution)?.value || "");
      const quote = model.durations?.find((item) => Number(item.duration_seconds) === duration);
      const supportedRatios = unique(model.aspect_ratios);
      const supportedResolutions = unique(model.resolutions);
      if (!quote || (supportedRatios.length && !supportedRatios.includes(ratio)) || (supportedResolutions.length && !supportedResolutions.includes(resolution))) {
        throw new Error("مدت یا مشخصات انتخاب‌شده با کاتالوگ زندهٔ این مدل سازگار نیست.");
      }
      setStatus(config, "قیمت زنده: "+format(quote.price_toman)+" تومان · در حال بررسی و رزرو اعتبار کیف پول…");
      let attachmentId = "";
      if (type === "i2v") {
        const file = $(config.image)?.files?.[0];
        attachmentId = await uploadI2VImage(session, file);
      }
      const requestId = crypto.randomUUID();
      const result = await callArmexApi(session, "", {
        action:"create_zharf_video", request_id:requestId, model:model.id, prompt,
        duration_seconds:duration,
        ...(ratio ? { aspect_ratio:ratio } : {}),
        ...(resolution ? { resolution } : {}),
        ...(type === "i2v" ? { attachment_id:attachmentId } : {}),
      });
      if (!result.success || !result.job?.id) throw new Error(result.error || "ثبت درخواست ویدئو ناموفق بود.");
      if (type === "t2v") renderGenerationProgress(config, "provider_check", "processing", "درخواست ثبت شد؛ رزرو "+format(result.reserved_toman || quote.price_toman)+" تومان انجام شده است. منتظر شروع تولید ژرف هستیم…");
      else setStatus(config, "درخواست ثبت شد؛ رزرو "+format(result.reserved_toman || quote.price_toman)+" تومان انجام شده است. در حال پیگیری وضعیت…");
      await poll(config, result.job.id, session, type);
    } catch (error) {
      const responsePayload = error?.payload || {};
      const ambiguousSubmissionCodes = new Set([
        "provider_job_id_conflict", "zharf_reconciliation_required",
        "provider_job_persistence_failed", "provider_submission_unknown",
        "provider_response_unverified", "provider_cost_unverified",
        "submission_transport_unknown",
      ]);
      if (ambiguousSubmissionCodes.has(responsePayload.error_code)) {
        const message = String(responsePayload.error || error?.message || "نتیجهٔ ثبت درخواست ژرف نامشخص است؛ رزرو حفظ شده و تا تعیین تکلیف، درخواست جدید ارسال نکن.");
        if (type === "t2v") renderGenerationProgress(config, "provider_check", "submission_unknown", message);
        setStatus(config, type === "t2v" ? "" : message, true);
        try { if (session) await loadWalletBalance?.(session); } catch { /* wallet refresh is best-effort */ }
        return; // Keep generation disabled: the provider may already have accepted this paid request.
      }
      const message = String(error?.message || "ساخت ویدئو ناموفق بود.");
      if (type === "t2v") renderGenerationProgress(config, "provider_check", "failed", message);
      setStatus(config, message, true);
      button.disabled = false;
      if (error?.status === 402) {
        const walletLink = document.querySelector('[data-page="wallet"]');
        if (walletLink) walletLink.click();
      }
    }
  };
  Object.entries(studios).forEach(([type, config]) => {
    $(config.model)?.addEventListener("change", () => { if (catalog) renderStudio(config,type); });
    $(config.duration)?.addEventListener("change", () => { if (catalog) renderPrice(config,type); });
    $(config.button)?.addEventListener("click", () => void submit(type));
    if (config.image && config.imageName) $(config.image)?.addEventListener("change", (event) => {
      const file = event.target.files?.[0];
      const target = $(config.imageName);
      if (target) target.textContent = file ? file.name+" · "+format(file.size/1024)+" کیلوبایت" : "تصویر هنوز انتخاب نشده است.";
    });
  });
  const openStudio = async (type) => {
    const config = studios[type]; if (!config || !$(config.model)) return;
    setStatus(config, "در حال دریافت مدل‌ها و تعرفهٔ زندهٔ ژرف…");
    if (type === "t2v") { const progress = $(config.progress); if (progress) progress.hidden = true; }
    try {
      await loadCatalog(); renderStudio(config,type);
      if (type === "t2v") {
        setStatus(config, "کاتالوگ ژرف دریافت شد؛ در حال بازیابی آخرین درخواست متن‌به‌ویدئو…");
        const session = await currentSession();
        const recent = await callArmexApi(session, "?action=zharf_video_recent");
        if (!recent?.success || !Array.isArray(recent.jobs)) throw new Error(recent?.error || "بازیابی درخواست قبلی ژرف ناموفق بود.");
        const previous = recent.jobs[0];
        if (previous?.id) {
          const active = ["submitting", "submission_unknown", "processing"].includes(previous.status);
          const button = $(config.button);
          if (button && active) button.disabled = true;
          renderGenerationProgress(config, previous.progress_stage, previous.status, "درخواست قبلی متن‌به‌ویدئو پیدا شد؛ بدون ارسال مجدد، وضعیت همان درخواست در حال بازیابی است.");
          setStatus(config, "");
          void poll(config, previous.id, session, "t2v");
        } else {
          setStatus(config, "کاتالوگ ژرف آماده است؛ درخواست قبلی متن‌به‌ویدئو برای این حساب پیدا نشد.");
        }
      } else {
        setStatus(config, "کاتالوگ ژرف دریافت شد؛ مشخصات مدل آمادهٔ انتخاب است (استودیوی تصویر‌به‌ویدئو).");
      }
      const price = $(config.price);
      if (price) price.textContent += catalog.prices_valid_until ? " اعتبار کاتالوگ تا "+new Date(catalog.prices_valid_until).toLocaleString("fa-IR")+"." : " اعتبار زمانی قیمت از ژرف اعلام نشده است.";
    } catch (error) {
      const price = $(config.price); if (price) price.textContent = String(error?.message || "دریافت تعرفه ناموفق بود.");
      const button = $(config.button); if (button) button.disabled = true;
    }
  };
  window.addEventListener("lokal:open-zharf-video-studio", (event) => void openStudio(event.detail?.type === "i2v" ? "i2v" : "t2v"));
  void loadCatalog().then(() => { Object.entries(studios).forEach(([type,config]) => renderStudio(config,type)); }).catch(() => {});
}
