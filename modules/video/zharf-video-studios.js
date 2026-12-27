import { mountZharfVideoOutput } from "./zharf-download-reveal.js";
const $ = (selector) => document.querySelector(selector);
const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms);
  Promise.resolve(promise).then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
});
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
  let manualReviewT2vJob = null;
  const activePolls = new Set();
  const pendingKey = (userId, type) => "lokal_zharf_video_pending_v1:" + type + ":" + userId;
  const selectionKey = (userId, type) => "lokal_zharf_video_selection_v1:" + type + ":" + userId;
  const outcomeNoticeKey = (userId, jobId) => "lokal_zharf_video_outcome_seen_v1:" + userId + ":" + jobId;
  const markOutcomeSeen = (userId, jobId) => {
    try { localStorage.setItem(outcomeNoticeKey(userId, jobId), "1"); } catch {}
  };
  const hasSeenOutcome = (userId, jobId) => {
    try { return localStorage.getItem(outcomeNoticeKey(userId, jobId)) === "1"; } catch { return false; }
  };
  const saveSelection = (userId, type) => {
    const config = studios[type];
    if (!config) return;
    try {
      localStorage.setItem(selectionKey(userId, type), JSON.stringify({
        model: $(config.model)?.value || "",
        duration: $(config.duration)?.value || "",
        ratio: $(config.ratio)?.value || "",
        resolution: $(config.resolution)?.value || "",
      }));
    } catch {}
  };
  const restoreSelection = (userId, type) => {
    const config = studios[type];
    if (!config) return;
    try {
      const value = JSON.parse(localStorage.getItem(selectionKey(userId, type)) || "null");
      if (!value || typeof value !== "object") return;
      const modelSelect = $(config.model);
      if (type !== "t2v" && modelSelect && value.model && [...modelSelect.options].some((option) => option.value === String(value.model))) {
        modelSelect.value = String(value.model);
      }
      renderStudio(config, type, type === "t2v");
      for (const [selector, selected] of [[config.duration,value.duration],[config.ratio,value.ratio],[config.resolution,value.resolution]]) {
        const target = $(selector);
        if (target && selected && [...target.options].some((option) => option.value === String(selected))) target.value = String(selected);
      }
      renderPrice(config, type);
    } catch {}
  };
  const persistSelection = async (type) => {
    try { const session = await currentSession(); saveSelection(session.user.id, type); } catch {}
  };
  const savePending = (userId, type, value) => {
    try { localStorage.setItem(pendingKey(userId, type), JSON.stringify({ ...value, savedAt: Date.now() })); } catch {}
  };
  const readPending = (userId, type) => {
    try {
      const value = JSON.parse(localStorage.getItem(pendingKey(userId, type)) || "null");
      return value && typeof value === "object" ? value : null;
    } catch { return null; }
  };
  const clearPending = (userId, type) => {
    try { localStorage.removeItem(pendingKey(userId, type)); } catch {}
  };
  const studios = {
    i2v: { model:"#zharf-i2v-model",imagePreview:"#zharf-i2v-preview",imagePreviewPlayer:"#zharf-i2v-preview-image",duration:"#zharf-i2v-duration",ratio:"#zharf-i2v-ratio",resolution:"#zharf-i2v-resolution",price:"#zharf-i2v-price",image:"#zharf-i2v-image",imageName:"#zharf-i2v-image-name",pickImage:"#zharf-i2v-pick-image",prompt:"#zharf-i2v-prompt",button:"#zharf-i2v-generate",status:"#zharf-i2v-status",output:"#zharf-i2v-output" },
    t2v: { model:"#zharf-t2v-model",duration:"#zharf-t2v-duration",ratio:"#zharf-t2v-ratio",resolution:"#zharf-t2v-resolution",price:"#zharf-t2v-price",prompt:"#zharf-t2v-prompt",button:"#zharf-t2v-generate",status:"#zharf-t2v-status",progress:"#zharf-t2v-progress",output:"#zharf-t2v-output" },
  };
  const modelsFor = (type) => {
    const models = (catalog?.models || []).filter((model) => model.type === type);
    return type === "t2v"
      ? models.sort((a, b) => Number(b.id === "minimax-h3-hyper-text-to-video") - Number(a.id === "minimax-h3-hyper-text-to-video"))
      : models;
  };
  const stageReveal = { provider_check:6, submitting:6, provider_processing:22, provider_ready:62, downloading:78, saving:91, finalizing:97 };
  let i2vProviderProcessingStartedAt = 0;
  const setMediaProcessing = (config, active, percent = null, stage = "provider_check") => {
    if (config !== studios.i2v) return;
    const preview = $(config.imagePreview);
    const overlay = preview?.querySelector("#zharf-i2v-processing-overlay");
    if (!preview || !overlay) return;
    preview.classList.toggle("is-processing", active);
    preview.classList.remove("is-indeterminate");
    overlay.hidden = !active;
    if (!active) {
      i2vProviderProcessingStartedAt = 0;
      overlay.style.removeProperty("transition");
      preview.style.removeProperty("--video-reveal");
      overlay.style.removeProperty("--video-reveal");
      return;
    }
    const value = Number(percent);
    const hasRealProgress = percent !== null && Number.isFinite(value) && value >= 0 && value <= 100;
    // Use real server progress whenever available. While the provider only
    // reports "processing", advance the visual reveal slowly and cap it before
    // the download stages; this is a visual activity cue, not a claimed percent.
    if (stage === "provider_processing" && !i2vProviderProcessingStartedAt) {
      i2vProviderProcessingStartedAt = Date.now();
    }
    const elapsed = i2vProviderProcessingStartedAt
      ? Math.max(0, Date.now() - i2vProviderProcessingStartedAt)
      : 0;
    const processingReveal = 22 + Math.min(34, elapsed / (180 * 1000) * 34);
    overlay.style.transition = stage === "provider_processing" ? "inset 8s linear" : "";
    const reveal = hasRealProgress
      ? Math.min(99, value)
      : stage === "provider_processing"
        ? Math.max(stageReveal.provider_processing, processingReveal)
        : (stageReveal[stage] ?? 6);
    preview.style.setProperty("--video-reveal", reveal + "%");
  };
  const setStatus = (config, message, error = false) => {
    const target = $(config.status);
    if (!target) return;
    target.textContent = message;
    target.classList.toggle("error", error);
  };
  const renderGenerationProgress = (config, stage, status, detail = "", percent = null) => {
    if (config !== studios.t2v) return;
    const panel = $(config.progress);
    if (!panel) return;
    const failed = ["failed", "canceled", "expired"].includes(status);
    const complete = ["completed", "billing_review"].includes(status);
    const stageName = String(stage || "provider_processing");
    const caption = panel.querySelector("[data-zharf-progress-caption]");
    const description = panel.querySelector("[data-zharf-progress-detail]");
    const track = panel.querySelector("[data-zharf-progress-track]");
    const bar = panel.querySelector("[data-zharf-progress-bar]");
    const message = String(detail || (stageName === "downloading" ? "در حال دریافت فایل ویدئو…" : stageName === "saving" ? "در حال ذخیره ویدئو…" : "موتور ژرف در حال تولید فریم‌های ویدئو است…"));
    const numericPercent = Number(percent);
    const hasPercent = percent !== null && percent !== undefined && Number.isFinite(numericPercent) && numericPercent >= 0 && numericPercent <= 100;
    if (caption) caption.textContent = complete ? "ویدئو آماده است"
      : failed ? "تولید ویدئو ناموفق بود"
      : status === "submission_unknown" ? "در حال بررسی درخواست قبلی؛ تولید جدیدی آغاز نشده است"
      : status === "submitting" ? "در حال بررسی ثبت درخواست قبلی…"
      : stageName === "provider_ready" ? "تولید تمام شد؛ دریافت فایل آغاز می‌شود"
      : stageName === "downloading" ? "در حال دانلود ویدئو…"
      : stageName === "saving" ? "در حال ذخیره ویدئو…"
      : stageName === "finalizing" ? "در حال نهایی‌سازی هزینه…"
      : stageName === "provider_check" ? "در حال بررسی و آماده‌سازی درخواست…"
      : "موتور ژرف در حال تولید ویدئو…";
    if (description) description.textContent = message;
    if (track) {
      track.classList.toggle("is-indeterminate", !failed && !complete && !hasPercent);
      track.classList.toggle("is-complete", complete);
      track.classList.toggle("is-failed", failed);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", "100");
      if (hasPercent) track.setAttribute("aria-valuenow", String(Math.round(numericPercent)));
      else track.removeAttribute("aria-valuenow");
    }
    if (bar) bar.style.width = complete ? "100%" : hasPercent ? numericPercent + "%" : "";
    const awaitingProviderConfirmation = status === "submission_unknown" || status === "submitting";
    const progressActive = !failed && !complete && !awaitingProviderConfirmation;
    const processingVideo = panel.querySelector(".zharf-generation-video");
    if (processingVideo) {
      if (progressActive) {
        if (processingVideo.paused) {
          const playback = processingVideo.play();
          if (playback && typeof playback.catch === "function") playback.catch(() => {});
        }
      } else {
        processingVideo.pause();
        try { processingVideo.currentTime = 0; } catch {}
      }
    }
    panel.hidden = !progressActive;
    panel.classList.toggle("is-active", progressActive);
    panel.dataset.stage = stageName;
    panel.setAttribute("aria-label", message);
    panel.setAttribute("aria-hidden", String(failed || complete));
  };
  const quoteFor = (model, duration, resolution) => {
    if (Array.isArray(model?.resolution_rates) && model.resolution_rates.length) {
      const rate = model.resolution_rates.find((item) => String(item.resolution).toLowerCase() === String(resolution).toLowerCase());
      return rate?.prices_by_duration?.find((item) => Number(item.duration_seconds) === duration) || null;
    }
    return model?.durations?.find((item) => Number(item.duration_seconds) === duration) || null;
  };
  const renderProviderCost = (config, job) => {
    const target = $(config.price);
    if (!target || !job || config !== studios.t2v) return;
    const estimate = Number(job.provider_estimated_cost_toman);
    const ceiling = Number(job.provider_max_cost_toman);
    const finalCost = Number(job.final_cost_toman);
    const lines = [];
    if (Number.isFinite(estimate) && estimate >= 0) lines.push("تخمین تأییدشده ژرف: " + format(estimate) + " تومان");
    if (Number.isFinite(ceiling) && ceiling >= 0) lines.push("سقف اعلام‌شده ژرف: " + format(ceiling) + " تومان");
    if (Number.isFinite(finalCost) && finalCost >= 0) lines.push("هزینه نهایی ثبت‌شده: " + format(finalCost) + " تومان");
    if (!lines.length) return;
    if (!target.dataset.providerBasePrice) target.dataset.providerBasePrice = target.textContent;
    target.textContent = target.dataset.providerBasePrice + " · " + lines.join(" · ");
  };
  const renderProviderRejectionCeiling = (config, payload) => {
    const target = $(config.price);
    const ceiling = Number(payload?.provider_max_cost_toman);
    if (!target || config !== studios.t2v || !Number.isFinite(ceiling) || ceiling < 0) return;
    target.textContent += " · سقف هزینه‌ای که ژرف برای این درخواست اعلام کرد: " + format(ceiling) + " تومان (درخواست رد شد؛ این مبلغ هزینه نهایی نیست).";
  };
  const renderPrice = (config, type) => {
    const model = modelsFor(type).find((item) => item.id === $(config.model)?.value);
    const duration = Number($(config.duration)?.value);
    const resolution = String($(config.resolution)?.value || "");
    const quote = quoteFor(model, duration, resolution);
    const target = $(config.price);
    if (!target) return;
    const button = $(config.button);
    if (!quote) {
      target.textContent = "برای این ترکیب قیمت معتبر دریافت نشد؛ تولید غیرفعال است.";
      delete target.dataset.acceptedPriceToman;
      if (button) button.disabled = true;
      return;
    }
    target.textContent = "قیمت نهایی LOKAL: " + format(quote.price_toman) + " تومان.";
    target.dataset.acceptedPriceToman = String(quote.price_toman);
    target.dataset.providerBasePrice = target.textContent;
    if (button && ![...activePolls].some((key) => key.startsWith(type + ":"))) button.disabled = false;
  };
  const renderStudio = (config, type, preferDefault = false) => {
    const models = modelsFor(type);
    const modelSelect = $(config.model);
    const previousModel = modelSelect?.value;
    fill(modelSelect, models.map((model) => model.id), "مدل فعالی برای این ابزار در کاتالوگ نیست");
    if (modelSelect && models.length) {
      [...modelSelect.options].forEach((option, index) => { option.textContent = models[index]?.name ? models[index].name + " · " + models[index].id : option.value; });
      if (preferDefault && type === "t2v" && models.some((model) => model.id === "minimax-h3-hyper-text-to-video")) {
        modelSelect.value = "minimax-h3-hyper-text-to-video";
      } else if (models.some((model) => model.id === previousModel)) {
        modelSelect.value = previousModel;
      } else if (type === "t2v" && models.some((model) => model.id === "minimax-h3-hyper-text-to-video")) {
        modelSelect.value = "minimax-h3-hyper-text-to-video";
      }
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
  };
  const loadCatalog = async () => {
    if (catalog) return catalog;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const response = await fetch("/api/video-pricing", { headers: { Accept:"application/json" }, cache:"no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || !Array.isArray(result.models)) throw new Error(result.error || "کاتالوگ زندهٔ سامانه دریافت نشد.");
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
    const conversation = await callArmexApi(session, "", { action:"create_conversation", title:"ساخت ویدئو با سامانه" });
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
  const showOutput = (config, job, metadata = {}) => {
    const target = $(config.output);
    if (!target || !job.video_url) return;
    const isT2V = config === studios.t2v;
    let mountTarget = target;
    let filename = config === studios.i2v ? "lokal-ai-zharf-i2v" : "lokal-ai-zharf-t2v";
    if (isT2V) {
      const jobId = String(job.id || metadata.id || "latest");
      let card = [...target.children].find((item) => item.dataset.zharfJobId === jobId);
      if (!card) {
        card = document.createElement("article");
        card.className = "zharf-video-history-item";
        card.dataset.zharfJobId = jobId;
        const heading = document.createElement("div");
        heading.className = "zharf-video-history-heading";
        const title = document.createElement("strong");
        title.textContent = metadata.created_at
          ? "ویدئوی تولیدشده · " + new Date(metadata.created_at).toLocaleString("fa-IR")
          : "ویدئوی تولیدشده";
        const model = document.createElement("span");
        model.textContent = metadata.model || "";
        heading.append(title, model);
        const player = document.createElement("div");
        player.className = "zharf-video-history-player";
        card.append(heading, player);
        target.prepend(card);
      }
      mountTarget = card.querySelector(".zharf-video-history-player") || card;
      filename += "-" + jobId.slice(0, 8);
    }
    mountZharfVideoOutput(mountTarget, job.video_url, {
      filename,
      onStatus: (message, error = false) => setStatus(config, message, error),
    });
  };
  const renderSavedVideoHistory = (config, jobs) => {
    const isT2V = config === studios.t2v;
    const list = $(isT2V ? "#zharf-t2v-history-list" : "#zharf-i2v-history-list");
    if (!list) return;
    const modelFamily = isT2V ? "text-to-video" : "image-to-video";
    const saved = (Array.isArray(jobs) ? jobs : []).filter((job) =>
      String(job.model || "").includes(modelFamily) &&
      ["completed", "billing_review"].includes(job.status)
    );
    list.replaceChildren();
    if (!saved.length) {
      const empty = document.createElement("p");
      empty.className = "muted-copy";
      empty.textContent = "هنوز ویدئوی ذخیره‌شده‌ای برای این استودیو وجود ندارد.";
      list.append(empty);
      return;
    }
    saved.forEach((job) => {
      const card = document.createElement("article");
      card.className = "zharf-saved-video-card";
      const title = document.createElement("strong");
      title.textContent = String(job.model || "I2V");
      const prompt = document.createElement("p");
      prompt.textContent = String(job.prompt || "تولید ویدئو").slice(0, 180);
      const date = document.createElement("small");
      date.textContent = job.created_at ? new Date(job.created_at).toLocaleString("fa-IR") : "";
      card.append(title, prompt, date);
      if (job.video_url) {
        const video = document.createElement("video");
        video.className = "zharf-saved-video-player";
        video.controls = true;
        video.playsInline = true;
        video.preload = "metadata";
        video.src = job.video_url;
        card.append(video);
      } else {
        const unavailable = document.createElement("small");
        unavailable.textContent = "پیوند امن ویدئو فعلاً در دسترس نیست.";
        card.append(unavailable);
      }
      list.append(card);
    });
  };
  const refreshSavedVideoHistory = async (config, session) => {
    try {
      const recent = await callArmexApi(session, "?action=zharf_video_recent");
      if (recent?.success && Array.isArray(recent.jobs)) renderSavedVideoHistory(config, recent.jobs);
    } catch (error) {
      console.warn("Zharf saved video history refresh deferred", error);
    }
  };
  const progressFromServerStage = (job) => {
    // Never invent a percentage from a stage name. Only render numeric progress
    // when the provider/API explicitly reports it; otherwise use the full-frame
    // indeterminate scan while the textual stage label reports the real phase.
    const reported = job?.progress_percent;
    if (reported === null || reported === undefined || reported === "") return null;
    const value = Number(reported);
    return Number.isFinite(value) && value >= 0 && value <= 100
      ? value
      : null;
  };
  const recoverPendingJob = async (config, session, type, pending) => {
    if (!pending?.requestId) return;
    const started = Date.now();
    while (Date.now() - started < 15 * 60 * 1000) {
      try {
        const recent = await callArmexApi(session, "?action=zharf_video_recent");
        const match = recent?.success && Array.isArray(recent.jobs)
          ? recent.jobs.find((job) => job.request_id === pending.requestId && job.model === pending.model)
          : null;
        if (match?.id) {
          const restored = { ...pending, jobId: match.id };
          savePending(session.user.id, type, restored);
          setMediaProcessing(config, true, progressFromServerStage(match), match.progress_stage);
          setStatus(config, "درخواست قبلی در سرور پیدا شد؛ همان Job در حال پیگیری است.");
          await poll(config, match.id, session, type, pending.startedAt || pending.savedAt);
          return;
        }
        setStatus(config, "در حال بازیابی همان درخواست از سرور؛ درخواست تازه‌ای ارسال نمی‌شود.");
      } catch (error) {
        setStatus(config, String(error?.message || "بازیابی درخواست قبلی ناموفق بود؛ تلاش مجدد ادامه دارد."), true);
      }
      await new Promise((resolve) => setTimeout(resolve, 8000));
    }
    setStatus(config, "نتیجهٔ ثبت همان درخواست هنوز از سرور دریافت نشده است؛ درخواست جدید تا تعیین تکلیف اعتبار مسدود می‌ماند.", true);
  };
  const poll = async (config, jobId, session, type, startedAt = null) => {
    const pollKey = type + ":" + jobId;
    if (activePolls.has(pollKey)) return;
    activePolls.add(pollKey);
    const labels = {
      processing:"سامانه در حال ساخت ویدئو است؛ وضعیت هر ۸ ثانیه بررسی می‌شود…",
      submission_unknown:"در حال بررسی ثبت یا لغو همان درخواست سامانه؛ رزرو اولیه حفظ شده است…",
      completed:"ویدئو آماده و در فضای خصوصی LOKAL ذخیره شد.",
      failed:"ساخت ویدئو ناموفق شد.",
      canceled:"سرویس‌دهنده درخواست تولید را متوقف کرد؛ اعتبار رزروشده بازگشت.",
      expired:"درخواست منقضی شد.",
      billing_review:"ویدئو ساخته شد اما تسویه نیازمند بررسی پشتیبانی است.",
    };
    const progressLabels = {
      provider_check:"در حال بررسی درخواست و آماده‌سازی موتور تولید ویدئو…",
      provider_processing:"موتور ژرف در حال تولید فریم‌های ویدئو است؛ این فرایند ممکن است چند دقیقه طول بکشد.",
      provider_ready:"تولید ویدئو تمام شد؛ دریافت فایل MP4 آغاز می‌شود.",
      downloading:"در حال دانلود فایل ویدئو از ژرف…",
      saving:"در حال ذخیره و اعتبارسنجی فایل در فضای خصوصی LOKAL…",
      finalizing:"در حال ثبت نتیجه و نهایی‌سازی هزینه…",
      completed:"ویدئو آماده و در فضای خصوصی LOKAL ذخیره شد.",
    };
    let completedWithoutUrlAttempts = 0;
    let checkedStatusOnce = false;
    const parsedStartedAt = typeof startedAt === "number" ? startedAt : Date.parse(String(startedAt || ""));
    const pollStartedAt = Number.isFinite(parsedStartedAt) && parsedStartedAt > 0 ? parsedStartedAt : Date.now();
    const maxBrowserPollMs = 15 * 60 * 1000;
    try {
      while (true) {
        if (checkedStatusOnce && Date.now() - pollStartedAt >= maxBrowserPollMs) {
          const elapsedMinutes = Math.floor((Date.now() - pollStartedAt) / 60000);
          setStatus(config, "بیش از " + elapsedMinutes.toLocaleString("fa-IR") + " دقیقه از انتظار گذشت؛ پیگیری مرورگر متوقف شد، اما Job اصلی در سرور محفوظ است. تولید تازه یا تغییر مدل انجام نده؛ استودیو را بعداً باز کن تا همین درخواست بررسی شود.", true);
          if (type === "t2v") renderGenerationProgress(config, "provider_processing", "processing", "زمان انتظار از حد معمول گذشت؛ نتیجه هنوز از سرویس‌دهنده تأیید نشده است. درخواست تکراری ارسال نکن.");
          return;
        }
        try {
          const result = await callArmexApi(session, "?action=zharf_video_status&job_id="+encodeURIComponent(jobId));
          if (!result.success || !result.job) throw new Error(result.error || "وضعیت ویدئو دریافت نشد.");
          const job = result.job;
          renderProviderCost(config, job);
          checkedStatusOnce = true;
          if (job.transient_status_error === true) {
            if (type === "i2v") setMediaProcessing(config, true, progressFromServerStage(job), job.progress_stage);
            setStatus(config, job.message || "پاسخ موقت سرویس‌دهنده دریافت نشد؛ پیگیری همان درخواست ادامه دارد و اعتبار دوباره رزرو نمی‌شود.", false);
            await new Promise((resolve) => setTimeout(resolve, 8000));
            continue;
          }
          if (job.needs_manual_review === true && job.provider_job_confirmed === false) {
            const reviewMessage = job.message || "درخواست بیش از زمان مجاز بلاتکلیف مانده و نیازمند بررسی دستی است؛ رزرو محفوظ است و درخواست تازه‌ای ارسال نکن.";
            setMediaProcessing(config, false);
            setStatus(config, reviewMessage, true);
            if (type === "t2v") renderGenerationProgress(config, "provider_check", "submission_unknown", reviewMessage);
            return;
          }
          const mismatch = job.error_code === "provider_cost_exceeds_accepted_quote";
          const refundTerminal = ["failed", "canceled", "expired"].includes(job.status);
          const refundConfirmed = job.refunded === true;
          const stageMessage = progressLabels[job.progress_stage] || labels[job.status] || "وضعیت: "+String(job.status || "نامشخص");
          if (type === "i2v") {
            const terminal = ["completed", "failed", "canceled", "expired", "billing_review"].includes(job.status);
            setMediaProcessing(config, !terminal, progressFromServerStage(job), job.progress_stage);
          }
          const reportedProgress = progressFromServerStage(job);
          const stageMessageWithProgress = job.progress_stage === "provider_processing" && reportedProgress !== null
            ? stageMessage + " · پیشرفت واقعی " + Math.round(reportedProgress).toLocaleString("fa-IR") + "٪"
            : stageMessage;
          const statusMessage = job.needs_manual_review === true && job.message
            ? job.message
            : refundTerminal
            ? refundConfirmed
              ? (job.status === "canceled" ? "سرویس‌دهنده درخواست تولید را متوقف کرد؛ بازگشت اعتبار در کیف پول تأیید شد." : "ساخت ویدئو ناموفق بود؛ اعتبار در کیف پول تأیید شد.")
              : "درخواست به وضعیت نهایی رسید، اما بازگشت اعتبار هنوز تأیید نشده است؛ رزرو حفظ شده و بررسی ادامه دارد."
            : stageMessageWithProgress;
          if (type === "t2v") {
            renderGenerationProgress(config, job.progress_stage, job.status, mismatch
              ? "درخواست در حال بررسی است."
              : statusMessage, job.progress_percent);
            setStatus(config, mismatch ? "درخواست به‌دلیل اختلاف مبلغ در حال پیگیری است؛ رزرو اولیه حفظ شده است." : "", refundTerminal && !refundConfirmed);
          } else {
            setStatus(config, mismatch
              ? "درخواست در حال بررسی است."
              : statusMessage, refundTerminal && !refundConfirmed);
          }
          if (job.status === "completed" || job.status === "billing_review") {
            if (job.video_url) {
              showOutput(config, job);
              if (type === "i2v" || type === "t2v") await refreshSavedVideoHistory(config, session);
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
            clearPending(session.user.id, type);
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
          } else setStatus(config, errorMessage, type === "i2v" ? false : true);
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
    if (type === "t2v") renderGenerationProgress(config, "provider_check", "processing", "در حال بررسی حساب و آماده‌سازی درخواست امن برای سامانه…");
    setStatus(config, type === "t2v" ? "" : "در حال بررسی حساب و آماده‌سازی درخواست امن…");
    let session = null;
    let lastResponse = null;
    try {
      session = await currentSession();
      if (type === "i2v") {
        const previousPending = readPending(session.user.id, "i2v");
        if (previousPending) {
          if (previousPending.jobId) {
            setMediaProcessing(config, true);
            setStatus(config, "درخواست قبلی هنوز تعیین تکلیف نشده؛ همان Job پیگیری می‌شود و درخواست تازه‌ای ارسال نخواهد شد.");
            void poll(config, previousPending.jobId, session, "i2v", previousPending.startedAt || previousPending.savedAt);
          } else {
            setMediaProcessing(config, true, progressFromServerStage(previousPending));
            setStatus(config, "پاسخ ثبت درخواست قبلی هنوز قطعی نیست؛ بازیابی همان درخواست از سرور ادامه پیدا می‌کند.");
            void recoverPendingJob(config, session, "i2v", previousPending);
          }
          return;
        }
      }
      if (type === "t2v" && manualReviewT2vJob) {
        const ageMs = Date.now() - Date.parse(String(manualReviewT2vJob.created_at || ""));
        const ageMinutes = Math.max(0, Math.floor(ageMs / 60000));
        if (manualReviewT2vJob.provider_job_confirmed === true || ageMs < 15 * 60 * 1000) {
          button.disabled = true;
          setStatus(config, "درخواست قبلی هنوز در بازه بررسی است؛ تا تعیین تکلیف آن درخواست جدید ارسال نمی‌شود.", true);
          return;
        }
        const accepted = window.confirm("درخواست قبلی با مدل " + String(manualReviewT2vJob.model || "نامشخص") + " پس از " + ageMinutes.toLocaleString("fa-IR") + " دقیقه هنوز از ژرف تأیید نشده است. اگر ادامه بدهی ممکن است درخواست قبلی همچنان در سمت سرویس‌دهنده فعال باشد و هزینه جداگانه ایجاد کند. آیا با آگاهی از این ریسک، درخواست جدید را شروع می‌کنی؟");
        if (!accepted) { button.disabled = false; return; }
        manualReviewT2vJob = null;
        clearPending(session.user.id, "t2v");
      }
      const displayedAcceptedPrice = Number($(config.price)?.dataset.acceptedPriceToman);
      await loadCatalog();
      const model = modelsFor(type).find((item) => item.id === $(config.model)?.value);
      if (!model) throw new Error("مدل انتخاب‌شده دیگر در کاتالوگ سامانه موجود نیست.");
      const prompt = String($(config.prompt)?.value || "").trim();
      if (!prompt || prompt.length > 1800) throw new Error("توضیح ویدئو باید بین ۱ تا ۱۸۰۰ نویسه باشد.");
      const duration = Number($(config.duration)?.value);
      const ratio = String($(config.ratio)?.value || "");
      const resolution = String($(config.resolution)?.value || "");
      const quote = quoteFor(model, duration, resolution);
      const supportedRatios = unique(model.aspect_ratios);
      const supportedResolutions = unique(model.resolutions);
      if (!quote || (supportedRatios.length && !supportedRatios.includes(ratio)) || (supportedResolutions.length && !supportedResolutions.includes(resolution))) {
        renderPrice(config, type);
        throw new Error("مدت یا مشخصات انتخاب‌شده با کاتالوگ زندهٔ این مدل سازگار نیست.");
      }
      if (!Number.isSafeInteger(displayedAcceptedPrice) || displayedAcceptedPrice !== Number(quote.price_toman)) {
        renderPrice(config, type);
        throw new Error("تعرفه از زمان نمایش به‌روزرسانی شده است؛ قیمت جدید را بررسی کن و دوباره دکمهٔ ساخت را بزن.");
      }
      setStatus(config, "در حال ثبت درخواست و رزرو اعتبار…");
      let attachmentId = "";
      if (type === "i2v") {
        setMediaProcessing(config, true);
        const file = $(config.image)?.files?.[0];
        attachmentId = await uploadI2VImage(session, file);
      }
      const requestId = crypto.randomUUID();
      const pending = { requestId, jobId: "", model: model.id, prompt, duration, ratio, resolution, attachmentId, acceptedPriceToman: Number(quote.price_toman), type, startedAt: Date.now() };
      savePending(session.user.id, type, pending);
      const result = await withTimeout(callArmexApi(session, "", {
        action:"create_zharf_video", request_id:requestId, model:model.id, prompt,
        accepted_price_toman:Number(quote.price_toman),
        duration_seconds:duration,
        ...(ratio ? { aspect_ratio:ratio } : {}),
        ...(resolution ? { resolution } : {}),
        ...(type === "i2v" ? { attachment_id:attachmentId } : {}),
      }), 90000, "پاسخ ثبت درخواست از سرور بیش از ۹۰ ثانیه طول کشید؛ وضعیت همان درخواست در حال بازیابی است.");
      lastResponse = result;
      renderProviderCost(config, result);
      if (result.job?.id) { pending.jobId = result.job.id; savePending(session.user.id, type, pending); }
      if (!result.success || !result.job?.id) throw new Error(result.error || "ثبت درخواست ویدئو ناموفق بود.");
      if (type === "t2v") { renderGenerationProgress(config, "provider_check", "processing"); setStatus(config, ""); }
      else setStatus(config, "درخواست ثبت شد؛ در حال پیگیری وضعیت…");
      await poll(config, result.job.id, session, type, pending.startedAt);
    } catch (error) {
      const responsePayload = error?.payload || lastResponse || {};
      if (responsePayload.error_code === "zharf_quote_changed") {
        if (session?.user?.id) clearPending(session.user.id, type);
        try { await loadCatalog(); renderPrice(config, type); } catch { /* retain the explicit no-reservation warning */ }
        const message = String(responsePayload.error || error?.message || "قیمت تغییر کرده است؛ تعرفهٔ تازه را بررسی و دوباره تأیید کن.");
        setStatus(config, message, true);
        button.disabled = false;
        return;
      }
      const ambiguousSubmissionCodes = new Set([
        "provider_job_id_conflict", "zharf_reconciliation_required",
        "provider_job_persistence_failed", "provider_submission_unknown",
        "provider_response_unverified", "provider_cost_unverified",
        "submission_transport_unknown",
      ]);
      if (ambiguousSubmissionCodes.has(responsePayload.error_code)) {
        if (type === "i2v") setMediaProcessing(config, responsePayload.error_code !== "zharf_reconciliation_required");
        if (session?.user?.id && responsePayload.error_code === "zharf_reconciliation_required") {
          clearPending(session.user.id, type);
        } else {
          const prior = readPending(session?.user?.id || "", type) || {};
          if (session?.user?.id) savePending(session.user.id, type, { ...prior, jobId: responsePayload.job?.id || prior.jobId || "" });
        }
        const message = String(responsePayload.error || error?.message || "نتیجهٔ ثبت درخواست سامانه نامشخص است؛ رزرو حفظ شده و تا تعیین تکلیف، درخواست جدید ارسال نکن.");
        if (type === "t2v") renderGenerationProgress(config, "provider_check", "submission_unknown", message);
        setStatus(config, type === "t2v" ? "" : message, true);
        if (type === "i2v" && session?.user?.id && responsePayload.error_code !== "zharf_reconciliation_required") {
          const pending = readPending(session.user.id, "i2v");
          if (pending?.requestId) void recoverPendingJob(config, session, "i2v", pending);
        }
        try { if (session) await loadWalletBalance?.(session); } catch { /* wallet refresh is best-effort */ }
        return; // Keep generation disabled: the provider may already have accepted this paid request.
      }
      renderProviderRejectionCeiling(config, responsePayload);
      const message = String(error?.message || "ساخت ویدئو ناموفق بود.");
      if (type === "t2v") renderGenerationProgress(config, "provider_check", "failed", message);
      if (type === "i2v") {
        const unresolved = readPending(session?.user?.id || "", "i2v");
        if (unresolved && !unresolved.jobId) {
          let recovered = null;
          try {
            const active = await callArmexApi(session, "?action=zharf_video_active");
            if (active?.success && Array.isArray(active.jobs)) recovered = active.jobs.find((job) => job.request_id === unresolved.requestId) || null;
          } catch { /* preserve the pending guard when server reconciliation is unavailable */ }
          if (recovered?.id) {
            unresolved.jobId = recovered.id;
            savePending(session.user.id, "i2v", unresolved);
            setMediaProcessing(config, true);
            setStatus(config, "درخواست ثبت‌شده در سرور پیدا شد؛ همان Job در حال پیگیری است.");
            button.disabled = true;
            void poll(config, recovered.id, session, "i2v", unresolved.startedAt);
            return;
          }
          setMediaProcessing(config, true);
          const detail = String(error?.message || responsePayload.error || "").replace(/[\\r\\n]+/g, " ").slice(0, 180);
          setStatus(config, "پاسخ ثبت درخواست از سرور دریافت نشد؛ درخواست تازه برای جلوگیری از کسر اعتبار تکراری غیرفعال است." + (detail ? " جزئیات خطا: " + detail : ""), true);
          button.disabled = true;
          return;
        }
        setMediaProcessing(config, false);
      }
      setStatus(config, message, true);
      button.disabled = false;
      if (error?.status === 402) {
        const walletLink = document.querySelector('[data-page="wallet"]');
        if (walletLink) walletLink.click();
      }
    }
  };
  Object.entries(studios).forEach(([type, config]) => {
    $(config.model)?.addEventListener("change", () => { if (catalog) renderStudio(config,type); void persistSelection(type); });
    $(config.duration)?.addEventListener("change", () => { if (catalog) renderPrice(config,type); void persistSelection(type); });
    $(config.ratio)?.addEventListener("change", () => { if (catalog) renderPrice(config,type); void persistSelection(type); });
    $(config.resolution)?.addEventListener("change", () => { if (catalog) renderPrice(config,type); void persistSelection(type); });
    $(config.button)?.addEventListener("click", () => void submit(type));
    if (config.pickImage && config.image) $(config.pickImage)?.addEventListener("click", () => $(config.image)?.click());
    if (config.image && config.imageName) $(config.image)?.addEventListener("change", (event) => {
      const file = event.target.files?.[0];
      const target = $(config.imageName);
      if (target) target.textContent = file ? file.name+" · "+format(file.size/1024)+" کیلوبایت" : "تصویر هنوز انتخاب نشده است.";
      if (type === "i2v") {
        const preview = $(config.imagePreview), image = $(config.imagePreviewPlayer);
        if (image?.dataset.objectUrl) URL.revokeObjectURL(image.dataset.objectUrl);
        if (image) { image.removeAttribute("src"); delete image.dataset.objectUrl; }
        if (file && image && ["image/jpeg","image/png","image/webp"].includes(file.type) && file.size > 0 && file.size <= 10 * 1024 * 1024) {
          const objectUrl = URL.createObjectURL(file);
          image.src = objectUrl; image.dataset.objectUrl = objectUrl;
          if (preview) preview.hidden = false;
        } else if (preview) preview.hidden = true;
        setMediaProcessing(config, false);
      }
    });
  });
  const openStudio = async (type) => {
    const config = studios[type]; if (!config || !$(config.model)) return;
    if (type === "i2v") { const output = $(config.output); if (output) output.replaceChildren(); }
    setStatus(config, "در حال دریافت مدل‌ها و تعرفهٔ زندهٔ سامانه…");
    if (type === "t2v") { const progress = $(config.progress); if (progress) progress.hidden = true; }
    try {
      const session = await currentSession();
      await loadCatalog();
      renderStudio(config,type,true);
      restoreSelection(session.user.id, type);
      if (type === "t2v") {
        setStatus(config, "کاتالوگ سامانه دریافت شد؛ در حال بازیابی آخرین درخواست متن‌به‌ویدئو…");
        const recent = await callArmexApi(session, "?action=zharf_video_recent");
        if (!recent?.success || !Array.isArray(recent.jobs)) throw new Error(recent?.error || "بازیابی درخواست قبلی سامانه ناموفق بود.");
        const t2vRecentJobs = recent.jobs.filter((job) => String(job.model || "").includes("text-to-video"));
        renderSavedVideoHistory(config, t2vRecentJobs);
        const completedJobs = t2vRecentJobs.filter((job) => ["completed", "billing_review"].includes(job.status));
        let restoredCount = 0;
        for (const previous of completedJobs) {
          try {
            const restored = await callArmexApi(session, "?action=zharf_video_status&job_id=" + encodeURIComponent(previous.id));
            if (restored?.success && restored.job?.video_url) {
              showOutput(config, restored.job, previous);
              restoredCount++;
            }
          } catch {
            // One expired signed URL or unavailable historical item must not hide the remaining videos.
          }
        }
        // Only provider-confirmed processing jobs are eligible for automatic browser polling.
        // Ambiguous "submitting"/"submission_unknown" rows have no verified provider ID;
        // reopening must not submit or retry them. After 15 minutes, a new paid request
        // is possible only through the explicit risk confirmation handled by the submit handler.
        const ambiguousJobs = t2vRecentJobs.filter((job) => ["submitting", "submission_unknown"].includes(job.status));
        const activeJobs = t2vRecentJobs.filter((job) => job.status === "processing");
        const latestAmbiguous = ambiguousJobs[0];
        const latestActive = activeJobs[0];
        const latestPending = [latestAmbiguous, latestActive].filter(Boolean)
          .sort((a, b) => Date.parse(String(b.created_at || "")) - Date.parse(String(a.created_at || "")))[0];
        manualReviewT2vJob = null;
        if (latestPending && ["submitting", "submission_unknown"].includes(latestPending.status)) {
          const latestAmbiguous = latestPending;
          const ageMs = Math.max(0, Date.now() - Date.parse(latestAmbiguous.created_at || Date.now()));
          const ageMinutes = Math.floor(ageMs / 60000);
          const button = $(config.button);
          const unresolvedModel = modelsFor("t2v").find((model) => model.id === latestAmbiguous.model)?.name || latestAmbiguous.model;
          const progress = $(config.progress);
          if (progress) progress.hidden = true;
          if (latestAmbiguous.provider_job_confirmed === true) {
            const modelSelect = $(config.model);
            if (modelSelect && modelsFor("t2v").some((model) => model.id === latestAmbiguous.model)) modelSelect.value = latestAmbiguous.model;
            renderStudio(config, "t2v");
            const restoreField = (selector, value) => {
              const target = $(selector);
              if (target && value !== null && value !== undefined && [...target.options].some((option) => option.value === String(value))) target.value = String(value);
            };
            restoreField(config.duration, latestAmbiguous.duration_seconds);
            restoreField(config.ratio, latestAmbiguous.aspect_ratio);
            restoreField(config.resolution, latestAmbiguous.resolution);
            renderPrice(config, "t2v");
            saveSelection(session.user.id, "t2v");
            if (button) button.disabled = true;
            setStatus(config, "شناسه درخواست قبلی در ژرف تأیید شده است؛ همان Job با مدل " + unresolvedModel + " در حال بررسی است. درخواست تازه‌ای ارسال نمی‌شود.");
            void poll(config, latestAmbiguous.id, session, "t2v", latestAmbiguous.created_at);
          } else if (ageMs < 15 * 60 * 1000) {
            const modelSelect = $(config.model);
            if (modelSelect && modelsFor("t2v").some((model) => model.id === latestAmbiguous.model)) modelSelect.value = latestAmbiguous.model;
            renderStudio(config, "t2v");
            const restoreField = (selector, value) => {
              const target = $(selector);
              if (target && value !== null && value !== undefined && [...target.options].some((option) => option.value === String(value))) target.value = String(value);
            };
            restoreField(config.duration, latestAmbiguous.duration_seconds);
            restoreField(config.ratio, latestAmbiguous.aspect_ratio);
            restoreField(config.resolution, latestAmbiguous.resolution);
            renderPrice(config, "t2v");
            saveSelection(session.user.id, "t2v");
            if (button) button.disabled = true;
            const pending = readPending(session.user.id, "t2v");
            if (pending && pending.requestId === latestAmbiguous.request_id) {
              pending.jobId = latestAmbiguous.id;
              savePending(session.user.id, "t2v", pending);
            }
            setStatus(config, "درخواست قبلی با مدل " + unresolvedModel + " هنوز در بازه بررسی ۱۵ دقیقه‌ای است؛ تا تعیین تکلیف آن تولید جدید غیرفعال است.", true);
          } else {
            // A stale provider-ID-less request remains a manual-review guard, not an active UI error.
            // Keep the unresolved reservation protected, but do not hijack the user's
            // current model/fields or show the same stale error on every studio visit.
            manualReviewT2vJob = latestAmbiguous;
            if (button) button.disabled = false;
            // Do not repeat an unresolved old submission as an error on every visit.
            // Its risk is surfaced only if the user explicitly starts another generation.
            setStatus(config, "");
          }
        } else if (latestPending?.id) {
          const latestActive = latestPending;
          const modelSelect = $(config.model);
          if (modelSelect && modelsFor("t2v").some((model) => model.id === latestActive.model)) modelSelect.value = latestActive.model;
          renderStudio(config, "t2v");
          const selectIfSupported = (selector, value) => {
            const target = $(selector);
            if (target && value !== null && value !== undefined && [...target.options].some((option) => option.value === String(value))) target.value = String(value);
          };
          selectIfSupported(config.duration, latestActive.duration_seconds);
          selectIfSupported(config.ratio, latestActive.aspect_ratio);
          selectIfSupported(config.resolution, latestActive.resolution);
          renderPrice(config, "t2v");
          saveSelection(session.user.id, "t2v");
          const activeModel = modelsFor("t2v").find((model) => model.id === latestActive.model);
          const modelName = activeModel?.name || latestActive.model;
          const button = $(config.button);
          if (button) button.disabled = true;
          renderGenerationProgress(config, latestActive.progress_stage, latestActive.status, "درخواست قبلی با مدل " + modelName + " همچنان در حال پردازش است؛ تولید جدیدی آغاز نشده است.");
          setStatus(config, "در حال ادامهٔ همان درخواست قبلی با مدل " + modelName + "؛ هیچ درخواست تازه‌ای ارسال نشده است.");
          void poll(config, latestActive.id, session, "t2v", latestActive.created_at);
        } else {
          const button = $(config.button);
          if (button) button.disabled = false;
          const historyMessage = restoredCount
            ? restoredCount.toLocaleString("fa-IR") + " ویدئوی قبلی از تاریخچه بازیابی شد."
            : "کاتالوگ آماده است؛ ویدئوی تکمیل‌شده‌ای در ۳۰ روز اخیر برای این حساب پیدا نشد.";
          const latestTerminal = t2vRecentJobs.find((job) => ["expired", "failed", "canceled"].includes(job.status));
          const terminalModel = latestTerminal ? (modelsFor("t2v").find((model) => model.id === latestTerminal.model)?.name || latestTerminal.model) : "";
          const refundAmount = Number(latestTerminal?.reserved_toman || 0).toLocaleString("fa-IR");
          const terminalAlreadyShown = latestTerminal && hasSeenOutcome(session.user.id, latestTerminal.id);
          const terminalMessage = latestTerminal && !terminalAlreadyShown
            ? (latestTerminal.status === "expired" ? "درخواست قبلی " + terminalModel + " منقضی شد."
              : latestTerminal.status === "canceled" ? "درخواست قبلی " + terminalModel + " لغو شد."
              : "درخواست قبلی " + terminalModel + " ناموفق بود.")
              + (latestTerminal.refund_confirmed === true
                ? " بازگشت " + refundAmount + " تومان تأیید شده است."
                : latestTerminal.refund_confirmed === false
                  ? " بازگشت اعتبار هنوز در گردش حساب تأیید نشده است."
                  : " وضعیت بازگشت اعتبار در گردش حساب هنوز تأیید نشده است.")
            : "";
          if (latestTerminal && !terminalAlreadyShown) markOutcomeSeen(session.user.id, latestTerminal.id);
          // Old ambiguous submissions are retained as a safety guard for a new paid
          // submission, but are never repeated as an entry-time error or banner.
          setStatus(terminalMessage || historyMessage);
          const progress = $(config.progress);
          if (progress) progress.hidden = true;
        }
      } else {
        setStatus(config, "کاتالوگ ژرف دریافت شد؛ در حال بازیابی وضعیت و نتیجهٔ درخواست‌های تصویر‌به‌ویدئو…");
        const session = await currentSession();
        const pending = readPending(session.user.id, "i2v");
        let previousJobId = pending?.jobId || "";
        let previousStartedAt = pending?.startedAt || pending?.savedAt || "";
        let matchingPendingFound = false;
        if (!previousJobId || pending?.requestId) {
          const recent = await callArmexApi(session, "?action=zharf_video_recent");
          if (!recent?.success || !Array.isArray(recent.jobs)) throw new Error(recent?.error || "بازیابی نتیجهٔ قبلی تصویر‌به‌ویدئو ناموفق بود.");
          const imageJobs = recent.jobs.filter((job) => String(job.model || "").includes("image-to-video"));
          renderSavedVideoHistory(config, imageJobs);
          const matchingPending = pending?.requestId
            ? imageJobs.find((job) => job.request_id === pending.requestId)
            : null;
          matchingPendingFound = Boolean(matchingPending?.id);
          const latestActive = imageJobs.find((job) => ["submitting", "submission_unknown", "processing"].includes(job.status));
          const latestTerminal = imageJobs.find((job) => ["completed", "billing_review", "failed", "canceled", "expired"].includes(job.status));
          const previous = pending?.requestId ? matchingPending : (latestActive || latestTerminal);
          if (previous?.id) {
            previousJobId = previous.id;
            previousStartedAt = previous.created_at || previousStartedAt;
            savePending(session.user.id, "i2v", {
              ...(pending || {}),
              requestId: previous.request_id || pending?.requestId,
              jobId: previousJobId,
              model: previous.model,
              startedAt: previousStartedAt,
            });
          }
        }
        if (previousJobId) {
          const button = $(config.button);
          if (button) button.disabled = true;
          setMediaProcessing(config, true);
          setStatus(config, "درخواست تصویر‌به‌ویدئوی قبلی پیدا شد؛ وضعیت و نتیجهٔ همان درخواست در حال بازیابی است و درخواست تازه‌ای ارسال نمی‌شود.");
          void poll(config, previousJobId, session, "i2v", previousStartedAt);
        } else if (pending?.requestId && !matchingPendingFound) {
          const button = $(config.button);
          if (button) button.disabled = true;
          setMediaProcessing(config, true);
          setStatus(config, "شناسهٔ درخواست قبلی ذخیره شده اما هنوز رکورد آن از سرور بازیابی نشده است؛ برای جلوگیری از تولید یا کسر اعتبار تکراری، درخواست تازه غیرفعال می‌ماند.", true);
        } else {
          const button = $(config.button);
          if (button) button.disabled = false;
          setMediaProcessing(config, false);
          setStatus(config, "کاتالوگ سامانه آماده است؛ درخواست قبلی تصویر‌به‌ویدئو برای این حساب پیدا نشد.");
        }
      }
    } catch (error) {
      const price = $(config.price); if (price) price.textContent = String(error?.message || "دریافت تعرفه ناموفق بود.");
      const button = $(config.button); if (button) button.disabled = true;
    }
  };
  window.addEventListener("lokal:open-zharf-video-studio", (event) => void openStudio(event.detail?.type === "i2v" ? "i2v" : "t2v"));
  void loadCatalog().then(() => { Object.entries(studios).forEach(([type,config]) => renderStudio(config,type)); }).catch(() => {});
}
