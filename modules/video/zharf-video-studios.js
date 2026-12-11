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
  const pendingKey = (type, userId) => "lokal_zharf_video_pending_v1:" + type + ":" + userId;
  const savePending = (type, userId, jobId) => {
    try { localStorage.setItem(pendingKey(type, userId), JSON.stringify({ jobId, savedAt: Date.now() })); } catch {}
  };
  const readPending = (type, userId) => {
    try {
      const value = JSON.parse(localStorage.getItem(pendingKey(type, userId)) || "null");
      return value && typeof value.jobId === "string" ? value.jobId : "";
    } catch { return ""; }
  };
  const clearPending = (type, userId) => {
    try { localStorage.removeItem(pendingKey(type, userId)); } catch {}
  };
  const studios = {
    i2v: { model:"#zharf-i2v-model",duration:"#zharf-i2v-duration",ratio:"#zharf-i2v-ratio",resolution:"#zharf-i2v-resolution",price:"#zharf-i2v-price",image:"#zharf-i2v-image",imageName:"#zharf-i2v-image-name",prompt:"#zharf-i2v-prompt",button:"#zharf-i2v-generate",status:"#zharf-i2v-status",output:"#zharf-i2v-output" },
    t2v: { model:"#zharf-t2v-model",duration:"#zharf-t2v-duration",ratio:"#zharf-t2v-ratio",resolution:"#zharf-t2v-resolution",price:"#zharf-t2v-price",prompt:"#zharf-t2v-prompt",button:"#zharf-t2v-generate",status:"#zharf-t2v-status",output:"#zharf-t2v-output" },
  };
  const modelsFor = (type) => (catalog?.models || []).filter((model) => model.type === type);
  const setStatus = (config, message, error = false) => {
    const target = $(config.status);
    if (!target) return;
    target.textContent = message;
    target.classList.toggle("error", error);
  };
  const renderPrice = (config, type) => {
    const model = modelsFor(type).find((item) => item.id === $(config.model)?.value);
    const duration = Number($(config.duration)?.value);
    const quote = model?.durations?.find((item) => Number(item.duration_seconds) === duration);
    const target = $(config.price);
    if (!target) return;
    if (!quote) { target.textContent = "برای این ترکیب قیمت معتبر دریافت نشد؛ تولید غیرفعال است."; return; }
    target.textContent = "قیمت نهایی: " + format(quote.price_toman) + " تومان · هزینهٔ ژرف " +
      format(quote.provider_cost_toman) + " + سهم ثابت LOKAL " + format(quote.markup_toman) + " تومان";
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
      processing:"ژرف در حال ساخت ویدئو است؛ وضعیت هر ۳۰ ثانیه بررسی می‌شود…",
      submission_unknown:"در حال بررسی ثبت یا لغو همان درخواست ژرف؛ رزرو اولیه حفظ شده است…",
      completed:"ویدئو آماده و در فضای خصوصی LOKAL ذخیره شد.",
      failed:"ساخت ویدئو ناموفق بود؛ اعتبار رزروشده بازگشت.",
      canceled:"درخواست لغو شد و اعتبار رزروشده بازگشت.",
      expired:"درخواست منقضی شد؛ اعتبار رزروشده بازگشت.",
      billing_review:"ویدئو ساخته شد اما تسویه نیازمند بررسی پشتیبانی است.",
    };
    try {
      while (true) {
        try {
          const result = await callArmexApi(session, "?action=zharf_video_status&job_id="+encodeURIComponent(jobId));
          if (!result.success || !result.job) throw new Error(result.error || "وضعیت ویدئو دریافت نشد.");
          const job = result.job;
          const mismatch = job.error_code === "provider_cost_exceeds_accepted_quote";
          const estimated = job.provider_estimated_cost_toman !== null && job.provider_estimated_cost_toman !== undefined && Number.isFinite(Number(job.provider_estimated_cost_toman)) ? format(job.provider_estimated_cost_toman) + " تومان" : "نامشخص";
          const ceiling = job.provider_max_cost_toman !== null && job.provider_max_cost_toman !== undefined && Number.isFinite(Number(job.provider_max_cost_toman)) ? format(job.provider_max_cost_toman) + " تومان" : "نامشخص";
          setStatus(config, mismatch
            ? "برآورد ژرف: " + estimated + " · سقف هزینه: " + ceiling + " · رزرو اولیه: " + format(job.reserved_toman || 0) + " تومان. سقف از مبلغ تأییدشده بیشتر بود؛ لغو در حال پیگیری است و برداشت اضافه انجام نمی‌شود."
            : labels[job.status] || "وضعیت: "+String(job.status || "نامشخص") + (job.error_code ? " · "+job.error_code : ""));
          if (job.status === "completed" || job.status === "billing_review") showOutput(config, job);
          if (["completed","failed","canceled","expired","billing_review"].includes(job.status)) {
            clearPending(type, session.user.id);
            const button = $(config.button); if (button) button.disabled = false;
            await loadWalletBalance?.(session);
            return;
          }
        } catch (error) {
          setStatus(config, String(error?.message || "بررسی وضعیت ناموفق بود؛ رزرو اعتبار حفظ شده است."), true);
        }
        await new Promise((resolve) => setTimeout(resolve, 30000));
      }
    } finally {
      activePolls.delete(pollKey);
    }
  };
  const submit = async (type) => {
    const config = studios[type], button = $(config.button);
    if (!config || !button || button.disabled) return;
    button.disabled = true;
    setStatus(config, "در حال بررسی حساب و آماده‌سازی درخواست امن…");
    try {
      const session = await currentSession();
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
      savePending(type, session.user.id, result.job.id);
      setStatus(config, "درخواست ثبت شد؛ رزرو "+format(result.reserved_toman || quote.price_toman)+" تومان انجام شده است. در حال پیگیری وضعیت…");
      await poll(config, result.job.id, session, type);
    } catch (error) {
      setStatus(config, String(error?.message || "ساخت ویدئو ناموفق بود."), true);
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
    try {
      await loadCatalog(); renderStudio(config,type);
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        let pendingJobId = readPending(type, session.user.id);
        if (!pendingJobId) {
          let active = null;
          try { active = await callArmexApi(session, "?action=zharf_video_active"); } catch {}
          if (!active?.success || !Array.isArray(active.jobs)) {
            const button = $(config.button); if (button) button.disabled = true;
            setStatus(config, "نسخهٔ فعلی API هنوز بازیابی امن درخواست‌های قبلی را پشتیبانی نمی‌کند؛ تا به‌روزرسانی API، ساخت درخواست جدید غیرفعال است.", true);
            return;
          }
          const match = active.jobs.find((job) =>
            job.model === $(config.model)?.value ||
            (type === "t2v" && String(job.model || "").includes("text-to-video")) ||
            (type === "i2v" && String(job.model || "").includes("image-to-video"))
          );
          if (match?.id) {
            pendingJobId = match.id;
            savePending(type, session.user.id, pendingJobId);
          }
        }
        if (pendingJobId) {
          const button = $(config.button); if (button) button.disabled = true;
          setStatus(config, "درخواست قبلی پیدا شد؛ وضعیت و نتیجهٔ همان درخواست در حال بازیابی است…");
          void poll(config, pendingJobId, session, type);
          return;
        }
      }
      setStatus(config, "کاتالوگ ژرف دریافت شد؛ مشخصات مدل آمادهٔ انتخاب است.");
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
