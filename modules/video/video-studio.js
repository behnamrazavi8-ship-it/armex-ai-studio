const $ = (selector) => document.querySelector(selector);
const PENDING_KEY = "lokal_ai_alpha_video_pending_v1";
const DRAFT_KEY = "lokal_ai_alpha_video_image_draft_v1";
const statusLabels = {
  queued: "در صف ارسال به موتور ویدئو…",
  submitting: "در حال ارسال امن درخواست به Alpha AI…",
  processing: "Wan 2.2 در حال ساخت ویدئو است…",
  downloading: "ویدئو ساخته شد؛ در حال دریافت فایل و ذخیرهٔ امن…",
  saving: "دریافت کامل شد؛ در حال ذخیره در فضای خصوصی…",
  submission_unknown: "در حال بررسی وضعیت همان درخواست در آلفا؛ بدون ارسال دوباره و بدون رزرو اعتبار جدید…",
  completed: "ویدئو آماده و در تاریخچهٔ گفتگو ذخیره شد.",
  failed: "ساخت ویدئو ناموفق بود؛ مبلغ رزروشده به کیف پول ویدیو برگشت.",
};

export function initVideoStudio({ supabase, callArmexApi, loadWalletBalance }) {
  const form = $("#video-form");
  const input = $("#video-image");
  const preview = $("#video-image-preview");
  const imageEmpty = $("#video-image-empty");
  const outputEmpty = $("#video-output-empty");
  const prompt = $("#video-prompt");
  const cinematic = $("#video-cinematic");
  const status = $("#video-status");
  const submit = $("#video-generate");
  const history = $("#video-history");
  const reconcileButton = document.createElement("button");
  reconcileButton.type = "button";
  reconcileButton.className = "btn btn-ghost btn-small";
  reconcileButton.textContent = "بررسی درخواست‌های قبلی در آلفا";
  reconcileButton.hidden = true;
  reconcileButton.style.margin = "10px 0";
  const reconcileResult = document.createElement("div");
  reconcileResult.className = "video-status";
  reconcileResult.setAttribute("role", "status");
  reconcileResult.setAttribute("aria-live", "polite");
  if (history?.parentElement) {
    history.parentElement.insertBefore(reconcileButton, history);
    history.parentElement.insertBefore(reconcileResult, history);
  }
  const showReconciliation = (result) => {
    reconcileResult.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "نتیجهٔ بررسی فقط‌خواندنی آلفا";
    reconcileResult.append(heading);
    const summary = document.createElement("p");
    summary.textContent = "درخواست‌های نامشخص LOKAL: " + Number(result.local_unknown_count || 0).toLocaleString("fa-IR") +
      " · رکوردهای اخیر آلفا: " + Number(result.count || 0).toLocaleString("fa-IR");
    reconcileResult.append(summary);
    (Array.isArray(result.matches) ? result.matches : []).forEach((match, index) => {
      const section = document.createElement("section");
      section.className = "panel";
      const title = document.createElement("strong");
      title.textContent = "درخواست LOKAL " + (index + 1).toLocaleString("fa-IR") + " · " +
        (match.assessment === "likely" ? "تطبیق محتمل" : match.assessment === "ambiguous" ? "تطبیق نامطمئن" : "بدون مورد مشابه");
      const promptText = document.createElement("p");
      promptText.textContent = String(match.lokal_prompt || "");
      section.append(title, promptText);
      (Array.isArray(match.candidates) ? match.candidates : []).forEach((candidate) => {
        const detail = document.createElement("p");
        detail.textContent = "Alpha ID: " + String(candidate.alpha_generation_id || "—") +
          " · وضعیت: " + String(candidate.alpha_status || "نامشخص") +
          " · اختلاف زمان: " + (candidate.delta_seconds == null ? "—" : Number(candidate.delta_seconds).toLocaleString("fa-IR") + " ثانیه") +
          " · شباهت متن: " + (candidate.prompt_similarity == null ? "—" : Math.round(Number(candidate.prompt_similarity) * 100).toLocaleString("fa-IR") + "٪");
        section.append(detail);
      });
      reconcileResult.append(section);
    });
    if (!result.matches?.length) {
      const empty = document.createElement("p");
      empty.textContent = "در فهرست دریافتی، درخواست نامشخصی برای تطبیق پیدا نشد.";
      reconcileResult.append(empty);
    }
    const detailHeading = document.createElement("strong");
    detailHeading.textContent = "جزئیات مستقیم شناسه‌های آلفا";
    reconcileResult.append(detailHeading);
    (Array.isArray(result.details) ? result.details : []).forEach((detail) => {
      const section = document.createElement("section");
      section.className = "panel";
      const title = document.createElement("strong");
      title.textContent = "Alpha ID: " + String(detail.id || "—");
      const lines = [
        "جزئیات: " + String(detail.detail_status || "نامشخص"),
        "مدل: " + String(detail.model || "نامشخص"),
        "وضعیت: " + String(detail.status || "نامشخص"),
        "زمان ثبت: " + (detail.created_at ? new Date(detail.created_at).toLocaleString("fa-IR") : "نامشخص"),
        "زمان تکمیل: " + (detail.completed_at ? new Date(detail.completed_at).toLocaleString("fa-IR") : "ثبت نشده"),
        "پرامپت سینمایی: " + String(detail.cinematic_prompt || "در پاسخ آلفا موجود نیست"),
        "فایل خروجی: " + (detail.output_present ? "آدرس خروجی ثبت شده" : "آدرس خروجی وجود ندارد"),
        "نوع خروجی: " + String(detail.output_type || "نامشخص"),
        "پسوند: " + String(detail.output_extension || "نامشخص"),
        "Content-Type: " + String(detail.output_content_type || "بررسی نشده"),
        "تأیید MP4: " + (detail.mp4_verified === true ? "بله؛ HEAD با video/mp4 پاسخ داد" : detail.mp4_verified === false ? "خیر؛ فایل MP4 تأیید نشد" : "نامشخص؛ میزبان فایل امکان بررسی امن نداد"),
      ];
      section.append(title);
      if (detail.mp4_verified === true && typeof detail.playback_url === "string" &&
          detail.playback_url.startsWith("https://")) {
        const video = document.createElement("video");
        video.controls = true;
        video.autoplay = true;
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        video.src = detail.playback_url;
        video.style.display = "block";
        video.style.width = "100%";
        video.style.maxHeight = "70vh";
        video.style.margin = "12px 0";
        video.style.background = "#000";
        video.addEventListener("error", () => {
          const playbackError = document.createElement("p");
          playbackError.textContent = "پخش مستقیم این ویدئو در مرورگر ناموفق بود.";
          video.insertAdjacentElement("afterend", playbackError);
        }, { once: true });
        section.append(video);
      }
      lines.forEach((line) => {
        const p = document.createElement("p");
        p.textContent = line;
        section.append(p);
      });
      reconcileResult.append(section);
    });
    const warning = document.createElement("p");
    warning.textContent = "این گزارش فقط‌خواندنی است؛ هیچ وضعیت، رزرو اعتبار یا موجودی کیف پول تغییر نکرده است. تطبیق محتمل هنوز تأیید قطعی پرداخت یا تحویل نیست.";
    reconcileResult.append(warning);
  };
  reconcileButton.addEventListener("click", async () => {
    reconcileButton.disabled = true;
    reconcileResult.textContent = "در حال دریافت فهرست آلفا و تطبیق امن…";
    try {
      const session = await currentSession();
      if (session.user?.app_metadata?.lokal_payment_admin !== true) throw new Error("این قابلیت فقط برای مدیر مجاز است.");
      const result = await callArmexApi(session, "?action=alpha_video_reconcile");
      if (!result?.success || result.read_only !== true) throw new Error(result?.error || "تطبیق آلفا ناموفق بود.");
      showReconciliation(result);
    } catch (error) {
      reconcileResult.textContent = String(error?.message || "دریافت نتیجهٔ آلفا ناموفق بود.");
    } finally {
      reconcileButton.disabled = false;
    }
  });

  const priceNote = document.createElement("p");
  priceNote.className = "notice video-price-note";
  priceNote.textContent = "قیمت نهایی هر ویدئو: ۱۰٬۰۰۰ تومان";
  if (form) form.insertBefore(priceNote, form.firstChild);
  const imageOpen = $("#video-image-open");
  const imageClear = $("#video-image-clear");
  const imageName = $("#video-image-name");
  const imageUploadProgress = (() => {
    const panel = document.createElement("section");
    panel.hidden = true;
    panel.setAttribute("role", "status");
    panel.setAttribute("aria-live", "polite");
    panel.style.cssText = "margin:12px 0;padding:12px 14px;border:1px solid rgba(77,184,216,.3);border-radius:14px;background:rgba(9,24,34,.78);color:#d8edf5";
    const title = document.createElement("strong");
    title.textContent = "آماده‌سازی تصویر…";
    title.style.cssText = "display:block;font-size:12px;margin-bottom:8px";
    const track = document.createElement("div");
    track.style.cssText = "height:9px;border-radius:20px;overflow:hidden;background:#142b36";
    const bar = document.createElement("div");
    bar.style.cssText = "height:100%;width:0;border-radius:20px;background:linear-gradient(90deg,#4db8d8,#8ce5e6,#f0c98c);transition:width .15s ease";
    track.append(bar);
    const detail = document.createElement("p");
    detail.style.cssText = "margin:8px 0 0;font-size:11px;line-height:1.8;color:#a9c5d2";
    panel.append(title, track, detail);
    imageName?.parentElement?.append(panel);
    return {
      panel, title, detail, bar,
      update(label, percent = null, note = "") {
        panel.hidden = false;
        title.textContent = label;
        bar.style.width = percent == null ? "28%" : Math.max(0, Math.min(100, percent)) + "%";
        bar.style.opacity = percent == null ? ".72" : "1";
        detail.textContent = note || (percent == null ? "در حال انجام؛ لطفاً صفحه را باز نگه دار." : Math.round(percent).toLocaleString("fa-IR") + "٪");
      },
      hide() { panel.hidden = true; },
    };
  })();
  const progressPanel = $("#video-progress-panel");
  const progressTitle = $("#video-progress-title");
  const progressValue = $("#video-progress-value");
  const progressDetail = $("#video-progress-detail");
  const progressBar = $("#video-progress-bar");
  const progressVisual = $("#video-progress-visual");
  const progressVisualImage = $("#video-progress-visual-image");
  const progressVisualOverlay = $("#video-progress-visual-overlay");
  const outputPreview = $("#video-output-preview");
  const outputVideo = $("#video-output-video");
  let selectedFile = null;
  let uploadedReference = null;
  let previewUrl = null;
  let pollingJobId = null;
  let pollController = null;
  let lastDownloadRevealPercent = 0;
  let lastJobRevealPercent = 0;

  const downloadOutputButton = $("#video-output-download");
  const downloadOutputPanel = $("#video-output-download-panel");
  const downloadOutputTitle = $("#video-output-download-title");
  const downloadOutputPercent = $("#video-output-download-percent");
  const downloadOutputDetail = $("#video-output-download-detail");
  const downloadOutputBar = $("#video-output-download-bar");
  const downloadOutputOverlay = $("#video-output-download-overlay");
  const formatBytes = (bytes) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return "—";
    return (bytes / (1024 * 1024)).toLocaleString("fa-IR", { maximumFractionDigits: 1 }) + " مگابایت";
  };
  const showDownloadProgress = ({ percent = null, received = 0, total = 0, state = "downloading" } = {}) => {
    if (!downloadOutputPanel) return;
    downloadOutputPanel.hidden = false;
    downloadOutputPanel.classList.toggle("is-indeterminate", percent == null);
    if (downloadOutputTitle) downloadOutputTitle.textContent =
      state === "complete" ? "دانلود ویدئو کامل شد" :
      state === "failed" ? "دانلود کامل نشد" : "در حال دانلود ویدئوی نهایی";
    if (downloadOutputPercent) downloadOutputPercent.textContent =
      percent == null ? "…" : Math.max(0, Math.min(100, percent)).toLocaleString("fa-IR") + "٪";
    if (downloadOutputBar) downloadOutputBar.style.width =
      percent == null ? "" : Math.max(0, Math.min(100, percent)) + "%";
    if (downloadOutputOverlay) {
      // Only measured bytes advance the reveal; unknown total stays covered until complete.
      const visualReveal = state === "complete" ? 100 : percent == null ? lastDownloadRevealPercent : Math.min(99, Math.max(0, percent));
      lastDownloadRevealPercent = Math.max(lastDownloadRevealPercent, visualReveal);
      downloadOutputOverlay.hidden = false;
      downloadOutputOverlay.style.setProperty("--download-reveal", lastDownloadRevealPercent + "%");
      downloadOutputOverlay.classList.remove("is-indeterminate");
    }
    if (downloadOutputDetail) downloadOutputDetail.textContent =
      state === "complete" ? "دریافت کامل شد و فایل MP4 برای ذخیره به مرورگر تحویل داده شد." :
      state === "failed" ? "دریافت کامل یا بررسی سلامت فایل ناموفق بود؛ فایل ناقص ذخیره نشد." :
      total > 0 ? "دریافت‌شده: " + formatBytes(received) + " از " + formatBytes(total) :
      "دریافت‌شده: " + formatBytes(received) + " · حجم کل از سرور اعلام نشده است.";
  };
  downloadOutputButton?.addEventListener("click", async () => {
    if (!outputVideo?.src || downloadOutputButton.disabled) return;
    downloadOutputButton.disabled = true;
    lastDownloadRevealPercent = 0;
    showDownloadProgress({ percent: null, received: 0 });
    try {
      const response = await fetch(outputVideo.currentSrc || outputVideo.src, { cache: "no-store" });
      if (response.status !== 200) throw new Error("دریافت کامل فایل ممکن نشد (HTTP " + response.status + ").");
      const contentType = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (contentType !== "video/mp4" && contentType !== "application/octet-stream") {
        throw new Error("سرور به‌جای فایل MP4، نوع محتوای نامعتبر برگرداند.");
      }
      if (response.headers.has("content-range")) {
        throw new Error("سرور فقط بخشی از ویدئو را فرستاد؛ فایل ناقص ذخیره نشد.");
      }
      const total = Number(response.headers.get("content-length") || 0);
      const chunks = [];
      let received = 0;
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          const percent = total > 0 ? Math.min(99, Math.floor(received / total * 100)) : null;
          showDownloadProgress({ percent, received, total });
        }
      } else {
        const partialBlob = await response.blob();
        chunks.push(new Uint8Array(await partialBlob.arrayBuffer()));
        received = partialBlob.size;
      }
      if (total > 0 && received !== total) {
        throw new Error("دانلود ناقص بود: " + formatBytes(received) + " از " + formatBytes(total) + " دریافت شد. فایل ذخیره نشد.");
      }
      const blob = new Blob(chunks, { type: "video/mp4" });
      if (blob.size < 12) throw new Error("فایل دریافتی برای یک ویدئوی MP4 بیش از حد کوتاه است.");
      const signature = new Uint8Array(await blob.slice(4, 8).arrayBuffer());
      if (String.fromCharCode(...signature) !== "ftyp") {
        throw new Error("ساختار فایل دریافتی MP4 معتبر نیست؛ فایل ذخیره نشد.");
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "lokal-ai-video.mp4";
      anchor.rel = "noopener";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 120000);
      showDownloadProgress({ percent: 100, received, total: total || received, state: "complete" });
      setStatus("دریافت کامل شد و فایل MP4 برای ذخیره به مرورگر تحویل داده شد.");
    } catch (error) {
      console.warn("Video download failed", error);
      showDownloadProgress({ percent: null, state: "failed" });
      setStatus("دانلود فایل ویدئو روی دستگاه ناموفق بود؛ از گزینهٔ «بازکردن ویدئو در صفحهٔ جداگانه» کنار پخش‌کننده استفاده کن.", true);
    } finally {
      downloadOutputButton.disabled = false;
    }
  });

  const setStatus = (message, error = false) => {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("error", error);
  };

  const readPending = () => {
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return { job_id: raw };
      }
    } catch { return null; }
  };

  const savePending = (pending) => {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(pending)); } catch {}
  };
  const readDraft = () => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch { return null; }
  };
  const saveDraft = (draft) => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch {}
  };
  uploadedReference = readDraft();

  const submitPending = async (session, pending) => {
    const result = await callArmexApi(session, "", {
      action: "create_alpha_video",
      request_id: pending.request_id,
      conversation_id: pending.conversation_id,
      attachment_id: pending.attachment_id,
      prompt: pending.prompt,
      cinematic: pending.cinematic,
    });
    if (!result.success || !result.job?.id) {
      throw new Error(result.error || "ثبت درخواست ویدئو ناموفق بود؛ برای جلوگیری از هزینه تکراری، شناسه درخواست حفظ شد.");
    }
    pending.job_id = result.job.id;
    savePending(pending);
    return result;
  };

  const withUploadTimeout = async (task, timeoutMs, stage) => {
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(task),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(stage + " بیش از زمان مجاز طول کشید؛ اتصال را بررسی کن و دوباره تلاش کن.")), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  const currentSession = async () => {
    const { data: { session } } = await withUploadTimeout(
      () => supabase.auth.getSession(), 20000, "بررسی ورود به حساب"
    );
    if (!session) throw new Error("برای ساخت ویدئو ابتدا وارد حساب کاربری شو.");
    return session;
  };

  const createConversation = async (session) => {
    setStatus("مرحله ۱ از ۳ · در حال ایجاد گفتگوی خصوصی برای تصویر…");
    const result = await withUploadTimeout(
      () => callArmexApi(session, "", { action: "create_conversation", title: "ساخت ویدئو با Wan 2.2" }),
      30000, "ایجاد گفتگوی خصوصی"
    );
    if (!result.success || !result.conversation?.id) throw new Error(result.error || "ساخت گفتگوی ویدئو ناموفق بود.");
    return result.conversation.id;
  };

  const prepareImageForUpload = async (file) => {
    if (typeof createImageBitmap !== "function" || typeof document.createElement("canvas").toBlob !== "function") return file;
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const longest = Math.max(bitmap.width, bitmap.height);
      if (file.size <= 1_500_000 && longest <= 2048) return file;
      const scale = Math.min(1, 2048 / longest);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) return file;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.84));
      if (!blob || blob.size <= 0 || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
        type: "image/jpeg", lastModified: file.lastModified,
      });
    } catch (error) {
      console.warn("Wan 2.2 image optimization skipped", error);
      return file;
    } finally {
      bitmap?.close?.();
    }
  };

  const uploadThroughProxy = (session, reservation, file) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/video-image-upload", true);
    xhr.timeout = 90000;
    xhr.setRequestHeader("apikey", supabase.supabaseKey);
    xhr.setRequestHeader("authorization", "Bearer " + session.access_token);
    xhr.setRequestHeader("x-lokal-upload-bucket", reservation.bucket);
    xhr.setRequestHeader("x-lokal-upload-path", reservation.path);
    xhr.setRequestHeader("x-lokal-upload-token", reservation.token);
    xhr.setRequestHeader("x-lokal-upload-size", String(file.size));
    xhr.setRequestHeader("content-type", file.type);
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) {
        imageUploadProgress.update("در حال ارسال تصویر به فضای ذخیره‌سازی…", null,
          "حجم فایل: " + formatBytes(file.size));
        return;
      }
      const percent = Math.min(99, event.loaded / event.total * 100);
      imageUploadProgress.update("در حال ارسال تصویر…", percent,
        formatBytes(event.loaded) + " از " + formatBytes(event.total));
      setStatus("در حال ارسال تصویر · " + Math.round(percent).toLocaleString("fa-IR") + "٪");
    };
    xhr.onload = () => {
      let payload = {};
      try { payload = JSON.parse(xhr.responseText || "{}"); } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && payload.success === true && payload.uploaded === true) {
        imageUploadProgress.update("آپلود انجام شد؛ در حال بررسی سلامت تصویر…", 99,
          "انتقال فایل تمام شد؛ تأیید نهایی در حال انجام است.");
        resolve(payload);
      } else {
        reject(new Error(payload.error || "آپلود تصویر ناموفق بود (HTTP " + xhr.status + ")."));
      }
    };
    xhr.onerror = () => reject(new Error("ارتباط هنگام ارسال تصویر قطع شد؛ اتصال اینترنت را بررسی و دوباره تلاش کن."));
    xhr.ontimeout = () => reject(new Error("ارسال تصویر بیش از ۹۰ ثانیه طول کشید؛ فایل بهینه‌سازی‌شده یا اتصال اینترنت را بررسی کن."));
    xhr.onabort = () => reject(new Error("ارسال تصویر متوقف شد."));
    xhr.send(file);
  });

  const uploadReference = async (session, conversationId, file) => {
    imageUploadProgress.update("در حال آماده‌سازی تصویر…", null, "در حال دریافت مجوز امن آپلود.");
    setStatus("در حال دریافت مجوز امن آپلود تصویر…");
    const reservation = await withUploadTimeout(() => callArmexApi(session, "", {
      action: "create_media_upload",
      conversation_id: conversationId,
      filename: file.name,
      mime_type: file.type,
      size_bytes: file.size,
    }), 30000, "دریافت مجوز آپلود");
    if (reservation.success !== true || !reservation.attachment_id || !reservation.path ||
        !reservation.token || !reservation.bucket) {
      throw new Error(reservation.error || "مجوز امن آپلود تصویر کامل دریافت نشد؛ دوباره تلاش کن.");
    }

    imageUploadProgress.update("در حال ارسال تصویر…", 0, "حجم فایل آماده‌شده: " + formatBytes(file.size));
    setStatus("در حال ارسال تصویر به فضای ذخیره‌سازی…");
    await uploadThroughProxy(session, reservation, file);

    setStatus("تصویر ارسال شد؛ در حال تأیید نهایی…");
    const finalized = await withUploadTimeout(() => callArmexApi(session, "", {
      action: "complete_media_upload",
      attachment_id: reservation.attachment_id,
    }), 30000, "تأیید نهایی تصویر");
    if (!finalized.success || finalized.attachment?.status !== "ready") {
      throw new Error(finalized.error || "تأیید نهایی تصویر ناموفق بود.");
    }
    imageUploadProgress.update("تصویر با موفقیت آماده شد", 100, "حجم نهایی: " + formatBytes(file.size));
    return reservation.attachment_id;
  };

  const setImagePreview = (file) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = file ? URL.createObjectURL(file) : null;
    if (preview) {
      preview.src = previewUrl || "";
      preview.hidden = !previewUrl;
    }
    if (imageEmpty) imageEmpty.hidden = Boolean(previewUrl);
  };
  const sameFile = (draft, file) => Boolean(draft && file &&
    draft.file_name === file.name && draft.file_size === file.size &&
    draft.file_last_modified === file.lastModified);
  let uploadInProgress = false;
  const uploadSelectedImage = async () => {
    if (!selectedFile) return setStatus("ابتدا تصویر شروع ویدئو را انتخاب کن.", true);
    if (uploadInProgress) return;
    uploadInProgress = true;
    const fileBeingUploaded = selectedFile;
    if (imageOpen) imageOpen.disabled = true;
    setStatus("در حال بررسی ورود به حساب و آماده‌سازی آپلود تصویر…");
    try {
      const session = await currentSession();
      if (!sameFile(uploadedReference, fileBeingUploaded) || uploadedReference.user_id !== session.user.id) {
        imageUploadProgress.update("در حال بهینه‌سازی تصویر…", null, "در صورت بزرگ بودن عکس، حجم آن بدون تغییر محسوس در کیفیت کاهش می‌یابد.");
        const uploadFile = await withUploadTimeout(() => prepareImageForUpload(fileBeingUploaded), 30000, "بهینه‌سازی تصویر");
        const conversationId = await createConversation(session);
        const attachmentId = await uploadReference(session, conversationId, uploadFile);
        uploadedReference = {
          user_id: session.user.id,
          conversation_id: conversationId,
          attachment_id: attachmentId,
          file_name: fileBeingUploaded.name,
          file_size: fileBeingUploaded.size,
          file_last_modified: fileBeingUploaded.lastModified,
        };
        saveDraft(uploadedReference);
      }
      if (imageName) imageName.textContent = uploadedReference.file_name;
      if (imageClear) imageClear.hidden = false;
      if (imageOpen) imageOpen.textContent = "ارسال تصویر";
      imageUploadProgress.update("تصویر آماده است", 100, "تصویر ارسال و بررسی شد؛ حالا حرکت موردنظر را توضیح بده.");
      setStatus("تصویر آماده است؛ حالا حرکت موردنظر را توضیح بده.");
    } catch (error) {
      if (imageName) imageName.textContent = fileBeingUploaded.name + " · ارسال ناموفق";
      if (imageOpen) imageOpen.textContent = "ارسال دوباره";
      imageUploadProgress.update("ارسال تصویر ناموفق بود", null, String(error?.message || "بارگذاری تصویر ناموفق بود. دوباره تلاش کن."));
      setStatus(String(error?.message || "بارگذاری تصویر ناموفق بود. دوباره تلاش کن."), true);
    } finally {
      uploadInProgress = false;
      if (imageOpen) imageOpen.disabled = false;
    }
  };

  const addPlaybackFallback = (container, video, url) => {
    const openLink = document.createElement("a");
    openLink.href = url;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.className = "video-playback-fallback";
    openLink.textContent = "بازکردن ویدئو در صفحهٔ جداگانه";
    container.append(openLink);
    video.addEventListener("error", () => {
      if (container.querySelector(".video-playback-error")) return;
      const note = document.createElement("p");
      note.className = "video-playback-error";
      note.textContent = "پخش درون‌صفحه‌ای این فایل در مرورگر ناموفق شد؛ لینک بازکردن جداگانه را امتحان کن.";
      container.prepend(note);
    }, { once: true });
    video.addEventListener("loadeddata", () => {
      container.querySelector(".video-playback-error")?.remove();
    }, { once: true });
  };

  const renderCard = (job) => {
    if (job?.status !== "completed") return null;
    const card = document.createElement("article");
    card.className = "video-history-card";
    if (typeof job.video_url !== "string" || !job.video_url.startsWith("https://")) {
      const title = document.createElement("strong");
      title.textContent = "ویدئو ساخته و در فضای خصوصی ذخیره شده است";
      const detail = document.createElement("p");
      detail.textContent = "لینک پخش موقتاً آماده نیست؛ استودیو در حال دریافت دوبارهٔ لینک امن است. لازم نیست از برنامه خارج شوی.";
      card.append(title, detail);
      return card;
    }
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.setAttribute("aria-label", "ویدئوی ساخته‌شده");
    video.src = job.video_url;
    card.append(video);
    addPlaybackFallback(card, video, job.video_url);
    video.load();
    return card;
  };

  const loadHistory = async (session, retry = 0) => {
    if (!history) return;
    history.replaceChildren();
    history.setAttribute("aria-busy", "true");
    let retryForMissingLinks = false;
    try {
      const result = await callArmexApi(session, "?action=alpha_video_history");
      const completed = (Array.isArray(result.jobs) ? result.jobs : [])
        .filter((job) => job?.status === "completed");
      if (!completed.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "هنوز ویدئوی تکمیل‌شده‌ای در تاریخچه نیست.";
        history.append(empty);
      } else {
        completed.forEach((job) => {
          const card = renderCard(job);
          if (card) history.append(card);
          if (typeof job.video_url !== "string" || !job.video_url.startsWith("https://")) {
            retryForMissingLinks = true;
          }
        });
      }
    } catch (error) {
      const failed = document.createElement("div");
      failed.className = "empty";
      failed.textContent = "دریافت تاریخچه موقتاً ناموفق بود؛ دوباره تلاش می‌کنیم.";
      history.append(failed);
      console.warn("Video history unavailable", error);
      retryForMissingLinks = true;
    } finally {
      history.removeAttribute("aria-busy");
    }
    if (retryForMissingLinks && retry < 4) {
      window.setTimeout(() => {
        if (!document.hidden) void loadHistory(session, retry + 1);
      }, 3000);
    }
  };

  const renderProgress = (job) => {
    if (!progressPanel) return;
    const active = ["queued", "submitting", "processing", "submission_unknown", "completed"].includes(job?.status);
    progressPanel.hidden = !active;
    if (!active) {
      if (progressVisual) progressVisual.hidden = true;
      if (outputPreview) outputPreview.hidden = true;
      if (outputEmpty) outputEmpty.hidden = false;
      return;
    }
    if (progressVisual) progressVisual.hidden = job.status === "completed";
    if (progressVisualImage && preview?.src && progressVisualImage.src !== preview.src) {
      progressVisualImage.src = preview.src;
    }
    if (job.status === "completed" && !job.video_url) {
      if (progressVisual) progressVisual.hidden = true;
      if (progressTitle) progressTitle.textContent = "ویدئو ساخته و ذخیره شد؛ در حال آماده‌سازی پخش";
      if (progressDetail) progressDetail.textContent = "فایل نهایی در فضای خصوصی حساب ثبت شده است، اما لینک پخش هنوز آماده نیست. استودیو وضعیت لینک را دوباره بررسی می‌کند.";
      if (progressValue) progressValue.textContent = "۱۰۰٪";
      if (progressBar) {
        progressBar.classList.remove("indeterminate");
        progressBar.style.width = "100%";
      }
      if (outputPreview) outputPreview.hidden = true;
      if (outputEmpty) outputEmpty.hidden = false;
      return;
    }
    if (job.status === "completed" && typeof job.video_url === "string" &&
        job.video_url.startsWith("https://")) {
      if (progressVisual) progressVisual.hidden = true;
      if (progressTitle) {
        progressTitle.hidden = false;
        progressTitle.textContent = "ویدئو با موفقیت ساخته و ذخیره شد";
      }
      if (progressDetail) {
        progressDetail.hidden = false;
        progressDetail.textContent = "پردازش Wan 2.2، دریافت فایل MP4 و ذخیره در فضای خصوصی حساب کامل شد.";
      }
      if (progressValue) {
        progressValue.hidden = false;
        progressValue.textContent = "۱۰۰٪";
      }
      if (progressBar) {
        progressBar.hidden = false;
        progressBar.classList.remove("indeterminate");
        progressBar.style.width = "100%";
      }
      if (outputVideo) {
        outputVideo.controls = true;
        outputVideo.preload = "auto";
        outputVideo.playsInline = true;
        outputVideo.setAttribute("webkit-playsinline", "");
        if (outputVideo.src !== job.video_url) {
          outputVideo.src = job.video_url;
          outputVideo.load();
        }
      }
      if (outputPreview && outputVideo && !outputPreview.querySelector(".video-playback-fallback")) {
        addPlaybackFallback(outputPreview, outputVideo, job.video_url);
      }
      if (outputPreview) outputPreview.hidden = false;
      if (outputEmpty) outputEmpty.hidden = true;
      return;
    }
    if (progressTitle) progressTitle.hidden = false;
    if (progressDetail) progressDetail.hidden = false;
    if (progressValue) progressValue.hidden = false;
    if (progressBar) progressBar.hidden = false;
    if (outputPreview) outputPreview.hidden = true;
    let title = "Wan 2.2 در حال ساخت ویدئو";
    let detail = "درخواست در حال پردازش است؛ پس از آماده‌شدن فایل، آن را در فضای خصوصی ذخیره می‌کنیم.";
    let percent = null;
    if (job.status === "submission_unknown") {
      title = "در حال پیدا کردن نتیجهٔ همان درخواست در آلفا";
      detail = "برای جلوگیری از ساخت و کسر هزینهٔ تکراری، درخواست تازه‌ای ارسال نمی‌شود. نتیجهٔ قبلی به‌صورت امن بررسی می‌شود.";
      percent = null;
    } else if (job.download_stage === "downloading") {
      title = "در حال دریافت فایل ویدئو";
      detail = "فایل خروجی از موتور دریافت می‌شود.";
      percent = Number.isInteger(job.download_progress_percent) ? job.download_progress_percent : null;
    } else if (job.download_stage === "saving") {
      title = "در حال ذخیرهٔ ویدئو";
      detail = "دریافت فایل کامل شده و خروجی در فضای خصوصی حساب ذخیره می‌شود.";
      percent = Number.isInteger(job.download_progress_percent) ? job.download_progress_percent : 100;
    } else if (Number.isInteger(job.download_progress_percent)) {
      title = "در حال دریافت فایل ویدئو";
      detail = "فایل خروجی از موتور دریافت می‌شود.";
      percent = job.download_progress_percent;
    } else if (Number.isInteger(job.progress_percent)) {
      title = "Wan 2.2 در حال ساخت ویدئو";
      detail = "پیشرفت اعلام‌شده از موتور ویدئو.";
      percent = job.progress_percent;
    } else if (job.status === "queued") {
      title = "در صف ساخت ویدئو";
      detail = "درخواست ثبت شده و منتظر Worker است.";
    } else if (job.status === "submitting") {
      title = "در حال ارسال درخواست";
      detail = "درخواست به‌صورت امن به موتور ویدئو ارسال می‌شود.";
    }
    if (progressTitle) progressTitle.textContent = title;
    if (progressDetail) progressDetail.textContent = detail;
    if (progressValue) progressValue.textContent = percent === null ? "" : Number(percent).toLocaleString("fa-IR") + "٪";
    if (progressBar) {
      progressBar.classList.toggle("indeterminate", percent === null);
      progressBar.style.width = percent === null ? "" : Math.max(0, Math.min(100, percent)) + "%";
      progressBar.parentElement.hidden = true;
    }
    if (job.status === "completed") {
      percent = 100;
      lastJobRevealPercent = 100;
    }
    if (progressVisual) {
      progressVisual.hidden = false;
      if (percent !== null) lastJobRevealPercent = Math.max(lastJobRevealPercent, Math.max(0, Math.min(100, percent)));
      const reveal = lastJobRevealPercent;
      progressVisual.style.setProperty("--video-reveal", reveal + "%");
      progressVisual.classList.toggle("is-indeterminate", percent === null && job.status !== "failed");
      if (progressVisualOverlay) progressVisualOverlay.setAttribute("aria-label", percent === null
        ? "پیشرفت در حال انجام است"
        : "پیشرفت دریافت ویدئو " + reveal + " درصد");
    }
  };

  const pollJob = async (session, jobId) => {
    if (pollingJobId === jobId) return;
    lastJobRevealPercent = 0;
    pollingJobId = jobId;
    pollController?.abort();
    pollController = new AbortController();
    try {
      let completedWithoutUrlAttempts = 0;
      let walletRefreshedForCompletedJob = false;
      for (let attempt = 0; attempt < 330; attempt++) {
        if (pollController.signal.aborted) return;
        const result = await callArmexApi(session, "?action=alpha_video_status&job_id=" + encodeURIComponent(jobId));
        if (!result.success || !result.job) throw new Error(result.error || "وضعیت ویدئو دریافت نشد.");
        const job = result.job;
        renderProgress(job);
        const stage = job.download_stage === "downloading" ? "downloading" : job.download_stage === "saving" ? "saving" : job.status;
        setStatus(statusLabels[stage] || statusLabels[job.status] || "در حال پیگیری وضعیت ویدئو…");
        if (job.status === "completed") {
          if (!walletRefreshedForCompletedJob) {
            await loadWalletBalance(session);
            walletRefreshedForCompletedJob = true;
          }
          if (typeof job.video_url !== "string" || !job.video_url.startsWith("https://")) {
            completedWithoutUrlAttempts++;
            renderProgress(job);
            setStatus("ساخت و ذخیره ویدئو انجام شده، اما لینک نمایش هنوز از فضای خصوصی دریافت نشده است؛ در حال تلاش دوباره…", true);
            if (completedWithoutUrlAttempts >= 6) {
              await loadHistory(session);
              setStatus("ویدئو در سرور تکمیل و ذخیره شده، اما لینک پخش صادر نشد. درخواست محفوظ است؛ با بازکردن دوباره استودیو، دریافت لینک دوباره امتحان می‌شود.", true);
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 5000));
            continue;
          }
          try { localStorage.removeItem(PENDING_KEY); } catch {}
          renderProgress(job);
          await loadHistory(session);
          window.dispatchEvent(new CustomEvent("lokal:video-generation-completed", {
            detail: { job_id: job.id },
          }));
          setStatus(statusLabels.completed);
          return;
        }
        if (job.status === "failed") {
          if (progressPanel) progressPanel.hidden = true;
          try { localStorage.removeItem(PENDING_KEY); } catch {}
          await loadHistory(session);
          await loadWalletBalance(session);
          return;
        }
        if (job.status === "submission_unknown") {
          if (attempt % 3 === 0) {
            try {
              const recovery = await callArmexApi(session, "?action=alpha_video_recover");
              const recovered = recovery?.success === true &&
                Array.isArray(recovery.recovered_job_ids) &&
                recovery.recovered_job_ids.includes(jobId);
              if (recovered) {
                setStatus("درخواست قبلی در آلفا پیدا شد؛ بدون ارسال مجدد، پیگیری ساخت ادامه دارد.");
              }
            } catch (recoveryError) {
              console.warn("Alpha video recovery check deferred", recoveryError);
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 5000));
          continue;
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      setStatus("ساخت همچنان در پس‌زمینه ادامه دارد؛ با بازکردن دوبارهٔ استودیو می‌توانی وضعیت را پیگیری کنی.");
    } catch (error) {
      setStatus(String(error?.message || "پیگیری ویدئو موقتاً ناموفق بود؛ درخواست در سرور باقی می‌ماند."), true);
    } finally {
      if (pollingJobId === jobId) pollingJobId = null;
    }
  };

  const dropzone = $("#video-image-dropzone");
  imageOpen?.addEventListener("click", () => {
    if (!input || imageOpen.disabled) return;
    input.click();
  });

  const acceptSelectedImage = (file) => {
    selectedFile = file || null;
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size <= 0 || file.size > 20 * 1024 * 1024) {
      selectedFile = null;
      setImagePreview(null);
      setStatus("تصویر باید JPG، PNG یا WebP و حداکثر ۲۰ مگابایت باشد.", true);
      return;
    }
    uploadedReference = null;
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    setImagePreview(file);
    if (imageName) imageName.textContent = file.name + " · در حال ارسال…";
    if (imageOpen) imageOpen.textContent = "در حال بارگذاری تصویر…";
    void uploadSelectedImage();
  };

  input?.addEventListener("change", () => {
    const file = input.files?.[0] || null;
    input.value = "";
    acceptSelectedImage(file);
  });

  dropzone?.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("is-dragging");
  });
  dropzone?.addEventListener("dragleave", (event) => {
    if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove("is-dragging");
  });
  dropzone?.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-dragging");
    acceptSelectedImage(event.dataTransfer?.files?.[0] || null);
  });

  imageClear?.addEventListener("click", () => {
    if (uploadInProgress) return;
    selectedFile = null;
    uploadedReference = null;
    if (input) input.value = "";
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    setImagePreview(null);
    if (imageName) imageName.textContent = "هنوز تصویری انتخاب نشده است.";
    if (imageClear) imageClear.hidden = true;
    if (imageOpen) {
      imageOpen.disabled = false;
      imageOpen.textContent = "انتخاب تصویر از دستگاه";
    }
    imageUploadProgress.hide();
    setStatus("تصویر انتخاب‌شده پاک شد.");
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit?.disabled) return;
    const text = prompt?.value?.trim() || "";
    const useCinematic = cinematic?.checked !== false;
    if (!text || text.length > 1800) return setStatus("توضیح حرکت باید بین ۱ تا ۱۸۰۰ نویسه باشد.", true);
    let pending = readPending();
    if (pending?.job_id) {
      // The request already exists: resume its status/download UI instead of blocking the user.
      // Never create another provider request or reserve credits from this recovery path.
      submit.disabled = true;
      try {
        const session = await currentSession();
        setStatus("در حال بازیابی وضعیت همان درخواست و نمایش مراحل دریافت ویدئو…");
        await loadHistory(session);
        void pollJob(session, pending.job_id);
      } catch (error) {
        setStatus(String(error?.message || "بازیابی وضعیت درخواست ویدئو ناموفق بود."), true);
      } finally {
        submit.disabled = false;
      }
      return;
    }
    if (pending && (pending.prompt !== text || pending.cinematic !== useCinematic)) {
      return setStatus("یک درخواست قبلی هنوز تعیین تکلیف نشده است. همان توضیح را دوباره ارسال کن تا از رزرو اعتبار تکراری جلوگیری شود.", true);
    }
    if (!pending && (!uploadedReference?.attachment_id || !uploadedReference?.conversation_id)) return setStatus("ابتدا تصویر شروع ویدئو را انتخاب و بارگذاری کن.", true);
    submit.disabled = true;
    try {
      const session = await currentSession();
      if (!pending) {
        if (uploadedReference.user_id !== session.user.id) throw new Error("تصویر ارسال‌شده متعلق به این حساب نیست؛ دوباره تصویر را بارگذاری کن.");
        setStatus("مرحله ۱ از ۲ · آماده‌سازی درخواست امن…");
        pending = {
          request_id: crypto.randomUUID(),
          conversation_id: uploadedReference.conversation_id,
          attachment_id: uploadedReference.attachment_id,
          prompt: text,
          cinematic: useCinematic,
          file_name: uploadedReference.file_name,
          file_size: uploadedReference.file_size,
          file_last_modified: uploadedReference.file_last_modified,
          job_id: null,
        };
        // Persist the idempotency key and exact payload before the debit/enqueue request.
        savePending(pending);
      } else if (selectedFile && (
        pending.file_name !== selectedFile.name ||
        pending.file_size !== selectedFile.size ||
        pending.file_last_modified !== selectedFile.lastModified
      )) {
        throw new Error("برای تکرار امن درخواست قبلی، همان تصویر ورودی را انتخاب کن.");
      }
      setStatus("مرحله ۲ از ۲ · ثبت درخواست و رزرو اعتبار…");
      const result = await submitPending(session, pending);
      setStatus("درخواست ثبت شد؛ " + Number(result.amount_toman || result.credits_reserved || 10000).toLocaleString("fa-IR") + " تومان از کیف پول ویدیو رزرو شد. Worker پردازش را در پس‌زمینه ادامه می‌دهد.");
      await loadWalletBalance(session);
      await loadHistory(session);
      void pollJob(session, result.job.id);
    } catch (error) {
      if (error?.status === 402 || /موجودی کیف پول ویدیو برای ساخت ویدئو کافی نیست/i.test(String(error?.message || ""))) {
        const notice = $("#wallet-video-topup-notice");
        if (notice) notice.hidden = false;
        setStatus("موجودی کیف پول ویدیو کافی نیست؛ به صفحهٔ کیف پول منتقل شدی. شناسهٔ همین درخواست حفظ شده است.", true);
        window.lokalShowPage?.("wallet");
        return;
      }
      setStatus(String(error?.message || "ساخت ویدئو آغاز نشد. شناسه درخواست برای تلاش امن بعدی حفظ شد."), true);
    } finally {
      submit.disabled = false;
    }
  });

  window.addEventListener("lokal:open-video-studio", async () => {
    try {
      const session = await currentSession();
      reconcileButton.hidden = session.user?.app_metadata?.lokal_payment_admin !== true;
      await loadHistory(session);
      const pending = readPending();
      if (uploadedReference?.user_id === session.user.id && imageName) {
        imageName.textContent = uploadedReference.file_name;
        if (imageClear) imageClear.hidden = false;
        if (imageOpen) imageOpen.textContent = "ارسال تصویر";
        // Restore only this user's already-uploaded start image for the visual progress preview.
        try {
          const conversation = await callArmexApi(session, "?action=conversation&id=" + encodeURIComponent(uploadedReference.conversation_id));
          const attachment = Array.isArray(conversation.attachments)
            ? conversation.attachments.find((item) => item.id === uploadedReference.attachment_id)
            : null;
          if (typeof attachment?.signed_url === "string" && attachment.signed_url.startsWith("https://")) {
            if (preview) { preview.src = attachment.signed_url; preview.hidden = false; }
            if (imageEmpty) imageEmpty.hidden = true;
            if (progressVisualImage) progressVisualImage.src = attachment.signed_url;
          }
        } catch (previewError) {
          console.warn("Video start-image preview restore deferred", previewError);
        }
      }
      if (pending?.prompt && prompt && !prompt.value) prompt.value = pending.prompt;
      if (pending?.job_id) {
        // Opening the studio may only inspect an existing provider job; it must never enqueue or reserve again.
        void pollJob(session, pending.job_id);
      } else if (pending?.request_id && pending?.attachment_id) {
        // Restore the original recovery path: replay the same idempotency key and payload.
        // The API returns the existing job for this request_id rather than creating a second charge.
        try {
          const result = await submitPending(session, pending);
          await loadWalletBalance(session);
          await loadHistory(session);
          void pollJob(session, result.job.id);
        } catch (error) {
          setStatus(String(error?.message || "درخواست قبلی هنوز قابل تأیید نیست؛ شناسه آن حفظ شده است."), true);
        }
      }
    } catch (error) {
      setStatus(String(error?.message || "برای استفاده از استودیوی ویدئو وارد حساب شو."), true);
    }
  });
}
