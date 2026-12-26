import { mountZharfVideoOutput } from "./zharf-download-reveal.js";
const $ = (selector) => document.querySelector(selector);
const format = (value) => Number(value).toLocaleString("fa-IR", { maximumFractionDigits: 0 });
const ceilDecimalProduct = (value, multiplier) => {
  const match = String(value).trim().toLowerCase().match(/^([+]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);
  if (!match || !Number.isSafeInteger(multiplier) || multiplier < 0) return null;
  let digits = BigInt(match[2] + (match[3] || ""));
  let scale = (match[3] || "").length - Number(match[4] || 0);
  if (scale < 0) { digits *= 10n ** BigInt(-scale); scale = 0; }
  const top = digits * BigInt(multiplier), bottom = 10n ** BigInt(scale);
  const result = (top + bottom - 1n) / bottom;
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
};
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms);
  Promise.resolve(promise).then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
});

export function initZharfV2VStudio({ supabase, callArmexApi, loadWalletBalance }) {
  const ui = {
    model: "#zharf-v2v-model",
    video: "#zharf-v2v-video",
    videoName: "#zharf-v2v-video-name",
    preview: "#zharf-v2v-preview", previewPlayer: "#zharf-v2v-preview-player", pickVideo: "#zharf-v2v-pick-video", progress: "#zharf-v2v-progress",
    duration: "#zharf-v2v-duration",
    resolution: "#zharf-v2v-resolution",
    audio: "#zharf-v2v-audio",
    prompt: "#zharf-v2v-prompt",
    price: "#zharf-v2v-price",
    button: "#zharf-v2v-generate",
    status: "#zharf-v2v-status",
    output: "#zharf-v2v-output",
    savedVideos: "#zharf-v2v-history-list",
  };
  let catalog = null;
  let loadPromise = null;
  let activePolls = new Set();
  const pendingKey = (userId) => "lokal_zharf_video_pending_v1:v2v:" + userId;
  const savePending = (userId, value) => {
    try { localStorage.setItem(pendingKey(userId), JSON.stringify({ ...value, savedAt: value.savedAt || Date.now() })); } catch {}
  };
  const readPending = (userId) => {
    try {
      const value = JSON.parse(localStorage.getItem(pendingKey(userId)) || "null");
      return value && typeof value === "object" ? value : null;
    } catch { return null; }
  };
  const clearPending = (userId) => {
    try { localStorage.removeItem(pendingKey(userId)); } catch {}
  };
  let durationSeconds = 0;
  let durationExact = 0;

  const progressStyle = document.createElement("style");
  progressStyle.textContent = "@keyframes lokal-v2v-indeterminate{0%{background-position:100% 0}100%{background-position:-100% 0}}#zharf-v2v-status.is-progress-active::before{content:'';display:block;height:4px;width:100%;margin:0 0 10px;border-radius:20px;background:linear-gradient(90deg,rgba(77,184,216,.2),#4db8d8,#8ce5e6,#f0c98c,rgba(77,184,216,.2));background-size:200% 100%;animation:lokal-v2v-indeterminate 1.4s linear infinite}#zharf-v2v-preview.is-indeterminate #zharf-v2v-processing-overlay{animation:lokal-v2v-indeterminate 1.4s linear infinite}";
  document.head.append(progressStyle);
  const setMediaProcessing = (active, percent = null, _stage = "provider_check") => {
    const preview = $(ui.preview);
    const overlay = preview?.querySelector("#zharf-v2v-processing-overlay");
    const status = $(ui.status);
    if (!preview || !overlay) return;
    preview.classList.toggle("is-processing", active);
    overlay.hidden = !active;
    status?.classList.toggle("is-progress-active", active);
    if (!active) {
      preview.classList.remove("is-indeterminate");
      preview.style.removeProperty("--video-reveal");
      overlay.style.removeProperty("--video-reveal");
      return;
    }
    const value = Number(percent);
    const hasRealProgress = percent !== null && Number.isFinite(value) && value >= 0 && value <= 100;
    preview.classList.toggle("is-indeterminate", !hasRealProgress);
    if (hasRealProgress) preview.style.setProperty("--video-reveal", Math.min(99, value) + "%");
    else preview.style.removeProperty("--video-reveal");
  };
  // Only use a percentage actually reported by the server. Lifecycle stages
  // are not percentages; provider_processing must remain indeterminate.
  const progressFromServerStage = (job) => {
    const reported = job?.progress_percent;
    if (reported !== null && reported !== undefined && Number.isFinite(Number(reported))) {
      return Math.max(0, Math.min(100, Number(reported)));
    }
    return null;
  };
  const progressStageMessage = (job) => {
    const stage = String(job?.progress_stage || "");
    const percent = progressFromServerStage(job);
    if (stage === "provider_check" || stage === "submitting") return "در حال آماده‌سازی و ثبت درخواست ویرایش…";
    if (stage === "provider_processing" || job?.status === "processing") {
      return percent === null
        ? "مدل ژرف در حال ویرایش ویدئو است؛ درصد پیشرفت از سرویس‌دهنده اعلام نمی‌شود."
        : "مدل ژرف در حال ویرایش ویدئو است · پیشرفت واقعی " + Math.round(percent).toLocaleString("fa-IR") + "٪";
    }
    if (stage === "provider_ready") return "ویرایش در ژرف تکمیل شد؛ در حال دریافت فایل خروجی…";
    if (stage === "downloading") return percent === null
      ? "در حال دریافت فایل خروجی…"
      : "در حال دریافت فایل خروجی · " + Math.round(percent).toLocaleString("fa-IR") + "٪";
    if (stage === "saving") return "فایل ویرایش‌شده دریافت شد؛ در حال ذخیره در فضای خصوصی LOKAL…";
    if (stage === "finalizing") return "در حال نهایی‌سازی و ثبت نتیجه…";
    return "";
  };
  const setStatus = (message, error = false) => {
    const node = $(ui.status);
    if (!node) return;
    node.textContent = message;
    node.classList.toggle("error", error);
  };
  const currentSession = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("برای ویرایش ویدئو ابتدا وارد حساب کاربری شو.");
    return session;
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
        throw new Error(result.error || "اطلاعات قیمت در دسترس نیست.");
      }
      catalog = result;
      return result;
    })();
    try { return await loadPromise; } finally { loadPromise = null; }
  };
  // Allow only catalog-verified prompt-driven V2V models.
  // Seedance 2.5 Video Edit is an upscaling model, not prompt-driven content editing.
  const VERIFIED_PROMPT_EDIT_MODEL_IDS = new Set([
    "gemini-omni-flash-1-1-video-edit",
    "grok-imagine-video-edit",
    "flux-video-edit",
  ]);
  const models = () => (catalog?.models || []).filter((model) =>
    model.type === "v2v" && VERIFIED_PROMPT_EDIT_MODEL_IDS.has(model.id)
  );
  const selectedModel = () => models().find((model) => model.id === $(ui.model)?.value) || models()[0];
  const fill = (select, values, placeholder) => {
    if (!select) return;
    const previous = select.value;
    select.replaceChildren();
    if (!values.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = placeholder;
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
    if (values.map(String).includes(previous)) select.value = previous;
  };
  const renderPrice = () => {
    const model = selectedModel();
    const resolution = String($(ui.resolution)?.value || "");
    const rate = model?.resolution_rates?.find((item) => item.resolution === resolution);
    const target = $(ui.price);
    const button = $(ui.button);
    if (!target) return;
    if (!model) {
      target.textContent = "قیمت نهایی پس از تأیید مدل نمایش داده می‌شود.";
      delete target.dataset.acceptedPriceToman;
      if (button) button.disabled = true;
      setStatus("فعلاً مدل تأییدشده‌ای برای ویرایش واقعی ویدئو در ژرف متصل نیست؛ ثبت درخواست برای جلوگیری از کسر اعتبار غیرفعال است.", true);
      return;
    }
    if (!rate) {
      target.textContent = "تعرفهٔ زنده برای این وضوح در دسترس نیست.";
      delete target.dataset.acceptedPriceToman;
      if (button) button.disabled = true;
      return;
    }
    if (!durationSeconds) {
      const minSourceDuration = Number(model.source_duration_min_seconds);
      const maxSourceDuration = Number(model.source_duration_max_seconds);
      target.textContent = "مدت ویدئو را انتخاب کن تا قیمت نهایی نمایش داده شود.";
      delete target.dataset.acceptedPriceToman;
      if (button) button.disabled = true;
      return;
    }
    const quote = rate.prices_by_duration?.find((item) => Number(item.duration_seconds) === durationSeconds);
    if (!quote || !Number.isSafeInteger(Number(quote.price_toman))) {
      target.textContent = "قیمت نهایی برای این مدت در دسترس نیست.";
      delete target.dataset.acceptedPriceToman;
      if (button) button.disabled = true;
      return;
    }
    target.textContent = "قیمت نهایی · " + durationSeconds.toLocaleString("fa-IR") + " ثانیه · " + resolution + " : " + format(quote.price_toman) + " تومان";
    target.dataset.acceptedPriceToman = String(quote.price_toman);
    if (button) button.disabled = false;
  };
  const renderCatalog = () => {
    const rows = models();
    fill($(ui.model), rows.map((row) => row.id), "مدل V2V فعالی در کاتالوگ نیست");
    const modelSelect = $(ui.model);
    if (modelSelect) {
      [...modelSelect.options].forEach((option, index) => {
        const row = rows[index];
        const max = Number(row?.source_duration_max_seconds);
        const resolutions = (row?.resolutions || []).join("، ");
        option.textContent = [row?.name || option.value,
          Number.isSafeInteger(max) ? "حداکثر " + max.toLocaleString("fa-IR") + " ثانیه" : "",
          resolutions].filter(Boolean).join(" · ");
      });
    }
    const model = selectedModel();
    let details = document.getElementById("zharf-v2v-model-details");
    if (!details && modelSelect?.parentElement) {
      details = document.createElement("small");
      details.id = "zharf-v2v-model-details";
      details.className = "field-hint";
      modelSelect.parentElement.append(details);
    }
    if (details) {
      const min = model?.source_duration_min_seconds;
      const max = Number(model?.source_duration_max_seconds);
      const durationLabel = Number.isSafeInteger(max)
        ? (min == null ? "حداکثر مدت ورودی: " + max.toLocaleString("fa-IR") + " ثانیه"
          : "مدت ورودی: " + Number(min).toLocaleString("fa-IR") + " تا " + max.toLocaleString("fa-IR") + " ثانیه")
        : "مدت ورودی در کاتالوگ مشخص نیست";
      details.textContent = durationLabel + " · رزولوشن‌های پشتیبانی‌شده: " + (model?.resolutions || []).join("، ");
    }
    fill($(ui.resolution), model?.resolutions || [], "وضوح اعلام نشده");
    const audio = $(ui.audio);
    if (audio) {
      audio.replaceChildren();
      const yes = document.createElement("option");
      yes.value = "true"; yes.textContent = "با صدای تولیدشده";
      const no = document.createElement("option");
      no.value = "false"; no.textContent = "بدون صدای تولیدشده";
      audio.append(yes, no);
      audio.value = "true";
      audio.disabled = !(model?.audio_options || []).length;
    }
    renderPrice();
  };
  const readDuration = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const value = Number(video.duration);
      URL.revokeObjectURL(url);
      if (!Number.isFinite(value) || value <= 0) reject(new Error("مدت ویدئو قابل تشخیص نیست."));
      else resolve(value);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("خواندن مشخصات ویدئو ناموفق بود."));
    };
    video.src = url;
  });
  const uploadVideo = async (session, file) => {
    const reservation = await callArmexApi(session, "", { action: "zharf_video_upload", mime_type: file.type, size_bytes: file.size });
    if (!reservation.success || !reservation.path || !reservation.token || !reservation.bucket) throw new Error(reservation.error || "مجوز آپلود امن ویدئو دریافت نشد.");
    const projectUrl = String(supabase.supabaseUrl || "").replace(/\\/+$/, "");
    let projectRef = "";
    try {
      const host = new URL(projectUrl).hostname;
      projectRef = host.endsWith(".supabase.co") ? host.slice(0, -".supabase.co".length) : "";
    } catch {}
    if (!projectRef) throw new Error("نشانی مستقیم فضای ذخیره‌سازی قابل تشخیص نیست.");
    // Supabase recommends the direct Storage hostname plus TUS for large or
    // unstable-network uploads. The signed token keeps the existing server-
    // authorized, one-file/one-path upload boundary; no service key reaches the browser.
    const endpoint = "https://" + projectRef + ".storage.supabase.co/storage/v1/upload/resumable";
    const encodeMetadata = (value) => btoa(String(value));
    const tusHeaders = { "Tus-Resumable": "1.0.0" };
    const request = async (url, options, timeoutMs = 60000) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, { ...options, signal: controller.signal, cache: "no-store" });
      } finally { clearTimeout(timer); }
    };
    const cleanup = async () => {
      await callArmexApi(session, "", { action: "zharf_video_delete_upload", input_video_path: reservation.path }).catch(() => {});
    };
    setStatus("در حال ایجاد اتصال امن و آماده‌سازی آپلود قطعه‌ای…");
    let uploadUrl = "";
    try {
      const create = await request(endpoint, {
        method: "POST",
        headers: {
          ...tusHeaders,
          "Upload-Length": String(file.size),
          "Upload-Metadata": [
            "bucketName " + encodeMetadata(reservation.bucket),
            "objectName " + encodeMetadata(reservation.path),
            "contentType " + encodeMetadata(file.type),
          ].join(","),
          "x-signature": reservation.token,
        },
      }, 45000);
      if (create.status !== 201) {
        const detail = await create.text().catch(() => "");
        throw new Error("ایجاد نشست آپلود قطعه‌ای ناموفق بود (HTTP " + create.status + ")" + (detail ? " · " + detail.slice(0, 180) : ""));
      }
      const location = create.headers.get("Location");
      if (!location) throw new Error("نشانی نشست آپلود از Storage دریافت نشد.");
      uploadUrl = new URL(location, endpoint).toString();
      if (new URL(uploadUrl).origin !== new URL(endpoint).origin) throw new Error("نشانی آپلود Storage معتبر نیست.");
      let offset = 0;
      const chunkSize = 6 * 1024 * 1024;
      let retries = 0;
      while (offset < file.size) {
        const end = Math.min(offset + chunkSize, file.size);
        setStatus("در حال ارسال امن ویدئو… " + Math.floor(offset / file.size * 100).toLocaleString("fa-IR") + "٪ · بخش " + (Math.floor(offset / chunkSize) + 1).toLocaleString("fa-IR"));
        try {
          const patch = await request(uploadUrl, {
            method: "PATCH",
            headers: { ...tusHeaders, "Upload-Offset": String(offset), "Content-Type": "application/offset+octet-stream" },
            body: file.slice(offset, end),
          }, 90000);
          if (patch.status !== 204) {
            const detail = await patch.text().catch(() => "");
            if (patch.status === 409 || patch.status >= 500) throw new Error("پاسخ موقت Storage هنگام ارسال قطعه: HTTP " + patch.status + (detail ? " · " + detail.slice(0, 120) : ""));
            throw new Error("Storage قطعهٔ ویدئو را نپذیرفت (HTTP " + patch.status + ")" + (detail ? " · " + detail.slice(0, 180) : ""));
          }
          const confirmed = Number(patch.headers.get("Upload-Offset"));
          if (!Number.isSafeInteger(confirmed) || confirmed <= offset || confirmed > file.size) throw new Error("موقعیت تأییدشدهٔ آپلود از Storage معتبر نیست.");
          offset = confirmed;
          retries = 0;
          setStatus("ارسال ویدئو تأیید شد · " + Math.floor(offset / file.size * 100).toLocaleString("fa-IR") + "٪");
        } catch (error) {
          if (retries >= 5) throw error;
          // Recover the server-confirmed offset before retrying; never resend
          // an already accepted chunk or claim progress that Storage has not confirmed.
          try {
            const head = await request(uploadUrl, { method: "HEAD", headers: tusHeaders }, 30000);
            if (head.ok) {
              const confirmed = Number(head.headers.get("Upload-Offset"));
              if (Number.isSafeInteger(confirmed) && confirmed >= 0 && confirmed <= file.size) {
                offset = confirmed;
                if (offset >= file.size) break;
              }
            }
          } catch {}
          retries += 1;
          const delay = Math.min(15000, 1500 * (2 ** (retries - 1)));
          setStatus("ارتباط آپلود ناپایدار شد؛ ادامه از آخرین بخش تأییدشده تا " + Math.ceil(delay / 1000).toLocaleString("fa-IR") + " ثانیهٔ دیگر…");
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
      if (offset !== file.size) throw new Error("آپلود کامل توسط Storage تأیید نشد.");
      setStatus("آپلود کامل و توسط Storage تأیید شد؛ در حال ثبت درخواست ویرایش…");
      return reservation.path;
    } catch (error) {
      await cleanup();
      if (error?.name === "AbortError") throw new Error("ارتباط با Storage بیش از زمان مجاز پاسخ نداد؛ فایل ناقص پاک‌سازی شد.");
      throw error;
    }
  };
  const renderRecentHistory = (jobs) => {
    const list = $(ui.savedVideos);
    if (!list) return;
    const saved = (Array.isArray(jobs) ? jobs : []).filter((job) =>
      ["completed", "billing_review"].includes(job.status) && VERIFIED_PROMPT_EDIT_MODEL_IDS.has(job.model)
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
      const heading = document.createElement("strong");
      heading.textContent = String(job.model || "V2V");
      const prompt = document.createElement("p");
      prompt.textContent = String(job.prompt || "ویرایش ویدئو").slice(0, 180);
      const date = document.createElement("small");
      date.textContent = job.created_at ? new Date(job.created_at).toLocaleString("fa-IR") : "";
      card.append(heading, prompt, date);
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
  const loadRecentHistory = async (session) => {
    const recent = await callArmexApi(session, "?action=zharf_video_recent");
    if (!recent?.success || !Array.isArray(recent.jobs)) throw new Error(recent?.error || "تاریخچهٔ V2V دریافت نشد.");
    renderRecentHistory(recent.jobs);
    return recent.jobs;
  };
  const showOutput = (job) => {
    const target = $(ui.output);
    if (!target || !job.video_url) return;
    mountZharfVideoOutput(target, job.video_url, {
      filename: "lokal-ai-zharf-v2v",
      onStatus: setStatus,
    });
  };
  const finishConfirmedTerminal = async (job, session) => {
    if (!job?.id || !["failed", "canceled", "expired"].includes(job.status) || job.refund_confirmed !== true) return false;
    clearPending(session.user.id);
    setMediaProcessing(false);
    const amount = Number(job.reserved_toman || 0);
    const message = job.error_code === "provider_cost_exceeds_accepted_quote"
      ? "برآورد نهایی پردازش از مبلغ تأییدشده بیشتر بود؛ برای جلوگیری از کسر اعتبار اضافه، درخواست لغو شد و بازگشت " + format(amount) + " تومان به کیف پول تأیید شده است."
      : job.status === "canceled"
      ? "سرویس‌دهنده درخواست ویرایش را متوقف کرد؛ علت جزئی از پاسخ قابل‌دسترسی ژرف برنگشت و بازگشت اعتبار تأیید شد."
      : job.error_code === "provider_rejected_400_video_required"
      ? "ژرف مدل قبلی را برای ویرایش محتوای ویدئو نپذیرفت؛ درخواست متوقف شد و بازگشت " + format(amount) + " تومان به کیف پول تأیید شده است."
      : "درخواست قبلی ناموفق شد؛ بازگشت " + format(amount) + " تومان به کیف پول تأیید شده است.";
    const detailedMessage = job.error_message ? message + " جزئیات سرویس‌دهنده: " + String(job.error_message).slice(0, 240) : message;
    setStatus(detailedMessage, true);
    const button = $(ui.button);
    if (button) button.disabled = false;
    await loadWalletBalance?.(session);
    return true;
  };
  let pendingRecoveryActive = false;
  const recoverPendingRequest = async (session, pending, initialError = null) => {
    if (!pending?.requestId || pendingRecoveryActive) return;
    pendingRecoveryActive = true;
    const started = Date.now();
    // Keep recovery bounded when the server endpoints are unavailable. If the
    // pending marker itself is already older than 15 minutes, a successful
    // active+recent absence check can clear it immediately without another wait.
    const maxWait = 2 * 60 * 1000;
    const pendingSince = Number(pending.startedAt || pending.savedAt || 0);
    const priorFailure = initialError ? {
      message: String(initialError?.payload?.error || initialError?.message || "پاسخ ثبت درخواست نامشخص بود.").slice(0, 260),
      status: Number.isFinite(Number(initialError?.status)) ? Number(initialError.status) : null,
      code: String(initialError?.payload?.error_code || "").slice(0, 100) || null,
    } : (pending.lastSubmissionError || null);
    if (priorFailure && !pending.lastSubmissionError) {
      pending.lastSubmissionError = priorFailure;
      savePending(session.user.id, pending);
    }
    const submissionDetail = priorFailure
      ? "خطای واقعی هنگام ثبت: " + priorFailure.message +
        (priorFailure.status ? " · HTTP " + priorFailure.status : "") +
        (priorFailure.code ? " · کد " + priorFailure.code : "") + ". "
      : "خطای ثبت اولیه در حافظهٔ این مرورگر موجود نیست. ";
    try {
      while (Date.now() - started < maxWait) {
        try {
          const [active, recent] = await Promise.all([
            callArmexApi(session, "?action=zharf_video_active"),
            callArmexApi(session, "?action=zharf_video_recent"),
          ]);
          const match = recent?.success && Array.isArray(recent.jobs)
            ? recent.jobs.find((job) => job.request_id === pending.requestId && VERIFIED_PROMPT_EDIT_MODEL_IDS.has(job.model))
            : null;
          if (match?.id) {
            if (await finishConfirmedTerminal(match, session)) return;
            const restored = { ...pending, jobId: match.id, model: match.model };
            savePending(session.user.id, restored);
            setMediaProcessing(true, progressFromServerStage(match), match.progress_stage);
            setStatus("درخواست قبلی در سرور پیدا شد؛ وضعیت و خروجی همان درخواست در حال دریافت است.");
            const button = $(ui.button); if (button) button.disabled = true;
            await poll(match.id, session, pending.startedAt || pending.savedAt);
            return;
          }
          const activeOk = active?.success === true && Array.isArray(active.jobs);
          const recentOk = recent?.success === true && Array.isArray(recent.jobs);
          const recentMatch = recentOk
            ? recent.jobs.find((job) => job.request_id === pending.requestId && VERIFIED_PROMPT_EDIT_MODEL_IDS.has(job.model))
            : null;
          const confirmedAbsent = activeOk && recentOk
            && !active.jobs.some((job) => job.request_id === pending.requestId)
            && !recentMatch
            && !recent.jobs.some((job) => job.request_id === pending.requestId);
          const ageMs = pendingSince > 0 ? Math.max(0, Date.now() - pendingSince) : null;
          const ageLabel = ageMs === null
            ? "زمان شروع درخواست در حافظهٔ مرورگر ثبت نشده"
            : Math.floor(ageMs / 60000).toLocaleString("fa-IR") + " دقیقه از ثبت محلی گذشته";
          if (confirmedAbsent && ageMs !== null && ageMs >= 15 * 60 * 1000) {
            clearPending(session.user.id);
            setMediaProcessing(false);
            const button = $(ui.button); if (button) button.disabled = false;
            setStatus("علت مشخص شد: سرور با موفقیت پاسخ داد، اما این شناسه در فهرست درخواست‌های فعال و اخیر وجود ندارد. پس از گذشت ۱۵ دقیقه، قفل محلی پاک شد؛ هیچ درخواست تازه‌ای در این مرحله ارسال نشد.");
            await loadWalletBalance?.(session);
            return;
          }
          const requestSuffix = String(pending.requestId || "").slice(-8);
          if (!activeOk || !recentOk) {
            const activeDetail = activeOk ? "فعال: پاسخ سالم، " + active.jobs.length + " مورد" :
              "فعال: " + String(active?.error || "پاسخ نامعتبر") + (active?.status ? " (HTTP " + active.status + ")" : "");
            const recentDetail = recentOk ? "اخیر: پاسخ سالم، " + recent.jobs.length + " مورد" :
              "اخیر: " + String(recent?.error || "پاسخ نامعتبر") + (recent?.status ? " (HTTP " + recent.status + ")" : "");
            setStatus("علت بازیابی هنوز خطای API است؛ " + activeDetail + "؛ " + recentDetail + "؛ شناسهٔ محلی …" + requestSuffix + "؛ " + ageLabel + ". رزرو و قفل حفظ شده‌اند.", true);
          } else {
            setStatus(submissionDetail + "علت فعلی: سرور در دسترس است، اما درخواست محلی …" + requestSuffix + " در فهرست فعال (" +
              active.jobs.length.toLocaleString("fa-IR") + " مورد) و اخیر (" +
              recent.jobs.length.toLocaleString("fa-IR") + " مورد) پیدا نشد. این یعنی هنوز Job قابل‌ردیابی برای این شناسه ثبت نشده؛ از روی این پاسخ نمی‌توان خطای سرویس‌دهنده را نتیجه گرفت. " +
              ageLabel + "؛ برای جلوگیری از کسر دوباره، ثبت درخواست جدید تا تعیین تکلیف قفل شده است.");
          }
        } catch (error) {
          setStatus(String(error?.message || "ارتباط با سرور برای بازیابی همان درخواست برقرار نشد؛ تلاش مجدد ادامه دارد."), true);
        }
        await new Promise((resolve) => setTimeout(resolve, 8000));
      }
      setStatus("هنوز پاسخ قطعی همان درخواست از سرور نرسیده است. درخواست جدید مسدود مانده تا از کسر اعتبار تکراری جلوگیری شود؛ بعداً همین استودیو را دوباره باز کن.", true);
    } finally { pendingRecoveryActive = false; }
  };
  const poll = async (jobId, session, startedAt = null) => {
    if (activePolls.has(jobId)) return;
    activePolls.add(jobId);
    const parsedStartedAt = typeof startedAt === "number" ? startedAt : Date.parse(String(startedAt || ""));
    const pollStartedAt = Number.isFinite(parsedStartedAt) && parsedStartedAt > 0 ? parsedStartedAt : Date.now();
    const maxBrowserPollMs = 15 * 60 * 1000;
    let checkedStatusOnce = false;
    const labels = {
      processing: "در حال ویرایش ویدئو؛ وضعیت هر ۸ ثانیه بررسی می‌شود…",
      submission_unknown: "در حال بررسی وضعیت درخواست…",
      completed: "ویدئوی ویرایش‌شده در فضای خصوصی LOKAL ذخیره شد.",
      failed: "ویرایش ویدئو ناموفق بود؛ اعتبار رزروشده بازگشت.",
      canceled: "سرویس‌دهنده درخواست ویرایش را متوقف کرد؛ اعتبار رزروشده بازگشت.",
      expired: "درخواست منقضی شد؛ اعتبار رزروشده بازگشت.",
      billing_review: "ویدئو آماده است اما تسویه نیازمند بررسی پشتیبانی است.",
    };
    try {
      while (true) {
        if (checkedStatusOnce && Date.now() - pollStartedAt >= maxBrowserPollMs) {
          const elapsedMinutes = Math.floor((Date.now() - pollStartedAt) / 60000);
          setStatus("بیش از " + elapsedMinutes.toLocaleString("fa-IR") + " دقیقه از شروع ویرایش گذشت؛ پیگیری مرورگر متوقف شد اما Job اصلی در سرور محفوظ است. درخواست تازه‌ای ارسال نکن؛ استودیو را بعداً باز کن تا همان Job بررسی شود.", true);
          return;
        }
        try {
          const result = await callArmexApi(session, "?action=zharf_video_status&job_id=" + encodeURIComponent(jobId));
          if (!result.success || !result.job) throw new Error(result.error || "وضعیت ویدئو دریافت نشد.");
          const job = result.job;
          checkedStatusOnce = true;
          if (job.transient_status_error === true) {
            setMediaProcessing(true, progressFromServerStage(job), job.progress_stage);
            setStatus(job.message || "پاسخ موقت سرویس‌دهنده دریافت نشد؛ پیگیری همان Job ادامه دارد و اعتبار دوباره رزرو نمی‌شود.", false);
            await new Promise((resolve) => setTimeout(resolve, 8000));
            continue;
          }
          if (job.needs_manual_review === true && job.provider_job_confirmed === false) {
            setMediaProcessing(false);
            setStatus(job.message || "درخواست V2V بیش از زمان مجاز بلاتکلیف مانده و نیازمند بررسی دستی است؛ درخواست تازه‌ای ارسال نکن.", true);
            return;
          }
          const mismatch = job.error_code === "provider_cost_exceeds_accepted_quote";
          const terminal = ["completed", "failed", "canceled", "expired", "billing_review"].includes(job.status);
          setMediaProcessing(!terminal, progressFromServerStage(job), job.progress_stage);
          const stageMessage = progressStageMessage(job);
          const mismatchMessage = ["failed", "canceled", "expired"].includes(job.status)
            ? "برآورد نهایی پردازش از مبلغ تأییدشده بیشتر بود؛ درخواست متوقف شد و بازگشت " + format(Number(job.reserved_toman || 0)) + " تومان به کیف پول تأیید شده است."
            : "برآورد نهایی پردازش از مبلغ تأییدشده بیشتر است؛ درخواست در حال لغو امن است و رزرو تا تأیید وضعیت نهایی حفظ می‌شود.";
          setStatus(job.needs_manual_review === true && job.message
            ? job.message
            : mismatch
              ? mismatchMessage
              : (stageMessage || labels[job.status] || "وضعیت: " + String(job.status || "نامشخص")) +
                (job.error_code ? " · " + job.error_code : "") +
                (job.error_message ? " · جزئیات ژرف: " + String(job.error_message).slice(0, 240) : ""));
          if (job.status === "completed" || job.status === "billing_review") {
            showOutput(job);
            await loadRecentHistory(session).catch((historyError) => console.warn("V2V saved history refresh deferred", historyError));
          }
          if (["completed", "failed", "canceled", "expired", "billing_review"].includes(job.status)) {
            clearPending(session.user.id);
            const button = $(ui.button);
            if (button) button.disabled = false;
            await loadWalletBalance?.(session);
            return;
          }
        } catch (error) {
          setStatus(String(error?.message || "بررسی وضعیت موقتاً ناموفق بود؛ پیگیری همان درخواست ادامه دارد و رزرو اعتبار حفظ شده است."), false);
        }
        await new Promise((resolve) => setTimeout(resolve, 8000));
      }
    } finally {
      activePolls.delete(jobId);
    }
  };
  const submit = async () => {
    const button = $(ui.button);
    if (!button || button.disabled) return;
    button.disabled = true;
    setStatus("در حال بررسی حساب و آماده‌سازی فایل ویدئو…");
    let session = null;
    try {
      session = await currentSession();
      const existingPending = readPending(session.user.id);
      if (existingPending) {
        if (existingPending.jobId) {
          setMediaProcessing(true);
          setStatus("درخواست قبلی هنوز تعیین تکلیف نشده؛ فقط همان Job پیگیری می‌شود و درخواست تازه‌ای ارسال نخواهد شد.");
          void poll(existingPending.jobId, session, existingPending.startedAt || existingPending.savedAt);
        } else {
          setMediaProcessing(true);
          setStatus("پاسخ ثبت درخواست هنوز دریافت نشده؛ در حال بازیابی همان درخواست از سرور…");
          void recoverPendingRequest(session, existingPending);
        }
        return;
      }
      const displayedAcceptedPrice = Number($(ui.price)?.dataset.acceptedPriceToman);
      await loadCatalog();
      const model = selectedModel();
      if (!model || !VERIFIED_PROMPT_EDIT_MODEL_IDS.has(model.id)) {
        throw new Error("مدل V2V تأییدشده در کاتالوگ زنده در دسترس نیست.");
      }
      const file = $(ui.video)?.files?.[0];
      if (!file || file.type !== "video/mp4" || file.size <= 0 || file.size > MAX_VIDEO_BYTES) {
        throw new Error("ویدئو باید MP4 و حداکثر ۵۰ مگابایت باشد.");
      }
      const minSourceDuration = model.source_duration_min_seconds == null ? null : Number(model.source_duration_min_seconds);
      const maxSourceDuration = Number(model.source_duration_max_seconds);
      if (!Number.isSafeInteger(maxSourceDuration) || (minSourceDuration !== null && !Number.isSafeInteger(minSourceDuration))) {
        throw new Error("محدودهٔ مدت ویدئوی ورودی در کاتالوگ قابل تأیید نیست.");
      }
      if ((minSourceDuration !== null && durationExact < minSourceDuration) || durationExact > maxSourceDuration || !durationSeconds) {
        const range = minSourceDuration === null ? "حداکثر " + maxSourceDuration.toLocaleString("fa-IR") : "بین " + minSourceDuration.toLocaleString("fa-IR") + " تا " + maxSourceDuration.toLocaleString("fa-IR");
        throw new Error("مدت ویدئوی ورودی باید " + range + " ثانیه باشد.");
      }
      const prompt = String($(ui.prompt)?.value || "").trim();
      if (!prompt || prompt.length > 1800) throw new Error("دستور ویرایش باید بین ۱ تا ۱۸۰۰ نویسه باشد.");
      const resolution = String($(ui.resolution)?.value || "");
      const rate = model.resolution_rates?.find((item) => item.resolution === resolution);
      if (!rate) throw new Error("تعرفهٔ زنده برای وضوح انتخاب‌شده موجود نیست.");
      const audio = String($(ui.audio)?.value || "true") === "true";
      const quote = rate.prices_by_duration?.find((item) => Number(item.duration_seconds) === durationSeconds);
      if (!quote || !Number.isSafeInteger(Number(quote.price_toman))) throw new Error("قیمت نهایی برای این مدت در دسترس نیست.");
      const estimatedTotal = Number(quote.price_toman);
      if (!Number.isSafeInteger(displayedAcceptedPrice) || displayedAcceptedPrice !== estimatedTotal) {
        renderPrice();
        throw new Error("تعرفه از زمان نمایش به‌روزرسانی شده است؛ قیمت جدید را بررسی کن و دوباره دکمهٔ ویرایش را بزن.");
      }
      setMediaProcessing(true);
      setStatus("در حال آپلود امن و ثبت درخواست…");
      const inputVideoPath = await uploadVideo(session, file);
      const requestId = crypto.randomUUID();
      const pending = { requestId, jobId: "", model: model.id, prompt, durationSeconds, resolution, audio, inputVideoPath, acceptedPriceToman: estimatedTotal, startedAt: Date.now() };
      savePending(session.user.id, pending);
      const result = await withTimeout(callArmexApi(session, "", {
        action: "create_zharf_video",
        request_id: requestId,
        model: model.id,
        prompt,
        duration_seconds: durationSeconds,
        accepted_price_toman: estimatedTotal,
        resolution,
        audio,
        input_video_path: inputVideoPath,
      }), 90000, "پاسخ ثبت درخواست از سرور بیش از ۹۰ ثانیه طول کشید؛ وضعیت همان درخواست در حال بازیابی است.");
      if (!result.success || !result.job?.id) {
        const error = new Error(result.error || "ثبت درخواست V2V ناموفق بود.");
        if (result.status) error.status = result.status;
        throw error;
      }
      pending.jobId = result.job.id;
      savePending(session.user.id, pending);
      setMediaProcessing(true);
      setStatus("درخواست ثبت شد؛ در حال پیگیری وضعیت…");
      await poll(result.job.id, session, pending.startedAt);
    } catch (error) {
      // These responses are definitive pre-reservation rejections; do not keep a stale local pending marker.
      const definitiveNoReservation = [400, 402, 422].includes(Number(error?.status)) ||
        ["zharf_quote_changed", "zharf_reconciliation_required"].includes(error?.payload?.error_code);
      if (definitiveNoReservation) clearPending(session?.user?.id || "");
      // A 502 from this endpoint is returned only after a definitive provider rejection
      // and confirmed refund; clear the local pending marker so the user can retry safely.
      if (error?.status === 502) clearPending(session?.user?.id || "");
      if (error?.payload?.error_code === "zharf_quote_changed") {
        clearPending(session?.user?.id || "");
        try { await loadCatalog(); renderPrice(); } catch { /* retain the explicit no-reservation warning */ }
      }
      // The API emits this exact message only before any paid request or wallet reservation.
      // Clear the local recovery lock and remove the uploaded source so the user can retry
      // after Zharf's live catalog becomes available again.
      const catalogRejectedBeforeSubmission = Number(error?.status) === 503 &&
        String(error?.message || "").includes("کاتالوگ زندهٔ سامانه در دسترس نیست؛ درخواست پولی ارسال نشد");
      if (catalogRejectedBeforeSubmission) {
        const rejectedPending = readPending(session?.user?.id || "");
        clearPending(session?.user?.id || "");
        if (rejectedPending?.inputVideoPath) {
          await callArmexApi(session, "", {
            action: "zharf_video_delete_upload",
            input_video_path: rejectedPending.inputVideoPath,
          }).catch(() => {});
        }
        setMediaProcessing(false);
        setStatus(String(error?.message || "کاتالوگ ژرف موقتاً در دسترس نیست؛ هیچ اعتباری کسر نشده است."), true);
        button.disabled = false;
        return;
      }
      const unresolved = readPending(session?.user?.id || "");
      if (unresolved && !unresolved.jobId) {
        let recovered = null;
        try {
          const recent = await callArmexApi(session, "?action=zharf_video_recent");
          if (recent?.success && Array.isArray(recent.jobs)) {
            recovered = recent.jobs.find((job) => job.request_id === unresolved.requestId || job.id === unresolved.jobId) || null;
          }
        } catch { /* keep the original pending request protected if reconciliation is unavailable */ }
        if (recovered?.id && await finishConfirmedTerminal(recovered, session)) return;
        if (recovered?.id) {
          unresolved.jobId = recovered.id;
          savePending(session.user.id, unresolved);
          setMediaProcessing(true);
          setStatus("درخواست ثبت‌شده در سرور پیدا شد؛ همان Job در حال پیگیری است.");
          button.disabled = true;
          void poll(recovered.id, session, unresolved.startedAt || unresolved.savedAt);
          return;
        }
        setMediaProcessing(true);
        setStatus("پاسخ ثبت درخواست هنوز قطعی نیست؛ بازیابی همان درخواست ادامه پیدا می‌کند. درخواست تکراری ارسال نکن.", true);
        button.disabled = true;
        void recoverPendingRequest(session, unresolved, error);
      } else {
        setMediaProcessing(false);
        setStatus(String(error?.payload?.error || error?.message || "ویرایش ویدئو ناموفق بود."), true);
        button.disabled = false;
      }
      if (error?.status === 402) {
        const walletLink = document.querySelector('[data-page="wallet"]');
        if (walletLink) walletLink.click();
      }
    }
  };

  $(ui.model)?.addEventListener("change", renderCatalog);
  $(ui.resolution)?.addEventListener("change", renderPrice);
  $(ui.audio)?.addEventListener("change", renderPrice);
  $(ui.button)?.addEventListener("click", () => void submit());
  $(ui.pickVideo)?.addEventListener("click", () => $(ui.video)?.click());
  $(ui.video)?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    durationSeconds = 0;
    durationExact = 0;
    const name = $(ui.videoName);
    if (name) name.textContent = file ? file.name + " · " + format(file.size / 1024) + " کیلوبایت" : "ویدئویی انتخاب نشده است.";
    const preview = $(ui.preview), player = $(ui.previewPlayer);
    if (player) {
      if (player.dataset.objectUrl) URL.revokeObjectURL(player.dataset.objectUrl);
      player.removeAttribute("src"); delete player.dataset.objectUrl;
      if (file && file.type === "video/mp4" && file.size > 0 && file.size <= MAX_VIDEO_BYTES) {
        const objectUrl = URL.createObjectURL(file); player.src = objectUrl; player.dataset.objectUrl = objectUrl;
        if (preview) preview.hidden = false;
      } else if (preview) preview.hidden = true;
    }
    if (!file) { renderPrice(); return; }
    if (file.type !== "video/mp4" || file.size <= 0 || file.size > MAX_VIDEO_BYTES) {
      setStatus("فقط ویدئوی MP4 تا سقف ۵۰ مگابایت پشتیبانی می‌شود.", true);
      renderPrice();
      return;
    }
    try {
      durationExact = await readDuration(file);
      durationSeconds = Math.ceil(durationExact);
      const model = selectedModel();
      const minSourceDuration = model?.source_duration_min_seconds == null ? null : Number(model.source_duration_min_seconds);
      const maxSourceDuration = Number(model?.source_duration_max_seconds);
      if (!Number.isSafeInteger(maxSourceDuration) || (minSourceDuration !== null && !Number.isSafeInteger(minSourceDuration))) {
        durationSeconds = 0;
        setStatus("محدودهٔ مدت ورودی در کاتالوگ قابل تأیید نیست.", true);
      } else if ((minSourceDuration !== null && durationExact < minSourceDuration) || durationExact > maxSourceDuration) {
        durationSeconds = 0;
        const range = minSourceDuration === null ? "حداکثر " + maxSourceDuration.toLocaleString("fa-IR") : "بین " + minSourceDuration.toLocaleString("fa-IR") + " تا " + maxSourceDuration.toLocaleString("fa-IR");
        setStatus("مدت ویدئو باید " + range + " ثانیه باشد.", true);
      } else {
        setStatus("ویدئوی ورودی آماده است؛ قیمت بر اساس مدت واقعی آن محاسبه شد.");
      }
    } catch (error) {
      durationSeconds = 0;
      setStatus(String(error?.message || "خواندن مدت ویدئو ناموفق بود."), true);
    }
    const durationNode = $(ui.duration);
    if (durationNode) durationNode.textContent = durationSeconds ? durationSeconds + " ثانیه" : "مدت نامشخص";
    renderPrice();
  });

  const openStudio = async () => {
    const output = $(ui.output); if (output) output.replaceChildren();
    setStatus("در حال دریافت مدل و تعرفهٔ زندهٔ سامانه…");
    try {
      await loadCatalog();
      renderCatalog();
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        try { await loadRecentHistory(session); } catch (historyError) { setStatus(String(historyError?.message || "بازیابی تاریخچهٔ ویدئوها ناموفق بود."), true); }
        const pending = readPending(session.user.id);
        let pendingJobId = pending?.jobId || "";
        if (!pendingJobId) {
          let active = null;
          try { active = await callArmexApi(session, "?action=zharf_video_active"); } catch {}
          if (!active?.success || !Array.isArray(active.jobs)) {
            const button = $(ui.button); if (button) button.disabled = true;
            setStatus("نسخهٔ فعلی API هنوز بازیابی امن درخواست‌های قبلی را پشتیبانی نمی‌کند؛ تا به‌روزرسانی API، ساخت درخواست جدید غیرفعال است.", true);
            return;
          }
          const match = active.jobs.find((job) => VERIFIED_PROMPT_EDIT_MODEL_IDS.has(job.model) && (!pending?.requestId || job.request_id === pending.requestId));
          if (match?.id) {
            pendingJobId = match.id;
            savePending(session.user.id, { ...(pending || {}), jobId: pendingJobId, model: match.model });
          }
          if (!pendingJobId && pending?.requestId) {
            let recent = null;
            try { recent = await callArmexApi(session, "?action=zharf_video_recent"); } catch {}
            const recovered = recent?.success && Array.isArray(recent.jobs)
              ? recent.jobs.find((job) => job.request_id === pending.requestId && VERIFIED_PROMPT_EDIT_MODEL_IDS.has(job.model))
              : null;
            if (recovered?.id) {
              pendingJobId = recovered.id;
              savePending(session.user.id, { ...pending, jobId: pendingJobId, model: recovered.model });
            }
          }
        }
        if (pendingJobId) {
          const button = $(ui.button); if (button) button.disabled = true;
          setStatus("درخواست قبلی پیدا شد؛ وضعیت و نتیجهٔ همان درخواست در حال بازیابی است…");
          void poll(pendingJobId, session, pending?.startedAt || pending?.savedAt);
          return;
        }
        if (pending?.requestId) {
          const button = $(ui.button); if (button) button.disabled = true;
          setMediaProcessing(true);
          setStatus("درخواست قبلی هنوز در حال ثبت یا بازیابی است؛ همان شناسه به‌صورت خودکار از سرور پیگیری می‌شود.");
          void recoverPendingRequest(session, pending);
          return;
        }
      }
      const model = selectedModel();
      const minSourceDuration = model?.source_duration_min_seconds == null ? null : Number(model.source_duration_min_seconds);
      const maxSourceDuration = Number(model?.source_duration_max_seconds);
      if (!Number.isSafeInteger(maxSourceDuration) || (minSourceDuration !== null && !Number.isSafeInteger(minSourceDuration))) {
        const button = $(ui.button); if (button) button.disabled = true;
        setStatus("محدودهٔ مدت ویدئوی ورودی در کاتالوگ قابل تأیید نیست؛ تولید غیرفعال است.", true);
        return;
      }
      const range = minSourceDuration === null ? "حداکثر " + maxSourceDuration.toLocaleString("fa-IR") : "بین " + minSourceDuration.toLocaleString("fa-IR") + " تا " + maxSourceDuration.toLocaleString("fa-IR");
      setStatus("استودیوی V2V آماده است؛ ویدئوی MP4 با مدت " + range + " ثانیه‌ای انتخاب کن.");
    } catch (error) {
      setStatus(String(error?.message || "دریافت مدل‌های V2V ناموفق بود."), true);
      const button = $(ui.button);
      if (button) button.disabled = true;
    }
  };
  window.addEventListener("lokal:open-zharf-v2v-studio", () => void openStudio());
  void loadCatalog().then(renderCatalog).catch(() => {});
}
