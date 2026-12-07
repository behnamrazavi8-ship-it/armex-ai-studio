const $ = (selector) => document.querySelector(selector);
const PENDING_KEY = "lokal_ai_alpha_video_pending_v1";
const DRAFT_KEY = "lokal_ai_alpha_video_image_draft_v1";
const statusLabels = {
  queued: "در صف ارسال به موتور ویدئو…",
  submitting: "در حال ارسال امن درخواست به Alpha AI…",
  processing: "Wan 2.2 در حال ساخت ویدئو است…",
  downloading: "ویدئو ساخته شد؛ در حال دریافت فایل و ذخیرهٔ امن…",
  saving: "دریافت کامل شد؛ در حال ذخیره در فضای خصوصی…",
  submission_unknown: "پاسخ ارسال آلفا نامشخص است؛ برای جلوگیری از درخواست تکراری، ارسال مجدد انجام نمی‌شود.",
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
  const progressPanel = $("#video-progress-panel");
  const progressTitle = $("#video-progress-title");
  const progressValue = $("#video-progress-value");
  const progressDetail = $("#video-progress-detail");
  const progressBar = $("#video-progress-bar");
  const outputPreview = $("#video-output-preview");
  const outputVideo = $("#video-output-video");
  let selectedFile = null;
  let uploadedReference = null;
  let previewUrl = null;
  let pollingJobId = null;
  let pollController = null;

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

  const currentSession = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("برای ساخت ویدئو ابتدا وارد حساب کاربری شو.");
    return session;
  };

  const createConversation = async (session) => {
    const result = await callArmexApi(session, "", { action: "create_conversation", title: "ساخت ویدئو با Wan 2.2" });
    if (!result.success || !result.conversation?.id) throw new Error(result.error || "ساخت گفتگوی ویدئو ناموفق بود.");
    return result.conversation.id;
  };

  const uploadReference = async (session, conversationId, file) => {
    const reservation = await callArmexApi(session, "", {
      action: "create_media_upload",
      conversation_id: conversationId,
      filename: file.name,
      mime_type: file.type,
      size_bytes: file.size,
    });
    if (!reservation.success || !reservation.token) throw new Error(reservation.error || "آماده‌سازی آپلود تصویر ناموفق بود.");
    const { error } = await supabase.storage.from(reservation.bucket)
      .uploadToSignedUrl(reservation.path, reservation.token, file, { contentType: file.type, upsert: false });
    if (error) throw new Error("آپلود تصویر ناموفق بود: " + error.message);
    const finalized = await callArmexApi(session, "", {
      action: "complete_media_upload",
      attachment_id: reservation.attachment_id,
    });
    if (!finalized.success || finalized.attachment?.status !== "ready") {
      throw new Error(finalized.error || "تأیید نهایی تصویر ناموفق بود.");
    }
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
  const uploadSelectedImage = async () => {
    if (!selectedFile) return setStatus("ابتدا تصویر شروع ویدئو را انتخاب کن.", true);
    if (imageOpen) imageOpen.disabled = true;
    setStatus("در حال بارگذاری تصویر در فضای خصوصی حساب…");
    try {
      const session = await currentSession();
      if (!sameFile(uploadedReference, selectedFile) || uploadedReference.user_id !== session.user.id) {
        const conversationId = await createConversation(session);
        const attachmentId = await uploadReference(session, conversationId, selectedFile);
        uploadedReference = {
          user_id: session.user.id,
          conversation_id: conversationId,
          attachment_id: attachmentId,
          file_name: selectedFile.name,
          file_size: selectedFile.size,
          file_last_modified: selectedFile.lastModified,
        };
        saveDraft(uploadedReference);
      }
      if (imageName) imageName.textContent = uploadedReference.file_name;
      if (imageClear) imageClear.hidden = false;
      if (imageOpen) imageOpen.textContent = "ارسال تصویر";
      setStatus("تصویر آماده است؛ حالا حرکت موردنظر را توضیح بده.");
    } catch (error) {
      if (imageOpen) imageOpen.textContent = "ارسال دوباره";
      setStatus(String(error?.message || "بارگذاری تصویر ناموفق بود. دوباره تصویر را انتخاب کن."), true);
    } finally {
      if (imageOpen) imageOpen.disabled = false;
    }
  };

  const renderCard = (job) => {
    const card = document.createElement("article");
    card.className = "video-history-card";
    const head = document.createElement("div");
    head.className = "video-history-head";
    const title = document.createElement("strong");
    title.textContent = "Wan 2.2 · " + new Date(job.created_at).toLocaleString("fa-IR");
    const badge = document.createElement("span");
    badge.className = "tag";
    badge.textContent = statusLabels[job.status] || String(job.status || "نامشخص");
    head.append(title, badge);
    const description = document.createElement("p");
    description.textContent = String(job.prompt || "");
    card.append(head, description);

    if (job.status === "completed" && job.video_url) {
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.playsInline = true;
      video.src = job.video_url;
      const download = document.createElement("button");
      download.type = "button";
      download.className = "btn btn-ghost btn-small video-download-button";
      download.textContent = "دانلود ویدئو";
      const downloadProgress = document.createElement("div");
      downloadProgress.className = "video-download-progress";
      downloadProgress.hidden = true;
      const downloadLabel = document.createElement("small");
      downloadLabel.textContent = "آماده‌سازی دانلود…";
      const downloadBar = document.createElement("progress");
      downloadBar.max = 100;
      downloadBar.value = 0;
      const downloadPercent = document.createElement("small");
      downloadPercent.textContent = "۰٪";
      downloadProgress.append(downloadLabel, downloadBar, downloadPercent);
      download.addEventListener("click", async () => {
        if (download.disabled) return;
        download.disabled = true;
        downloadProgress.hidden = false;
        downloadLabel.textContent = "در حال اتصال به فایل ویدئو…";
        downloadPercent.textContent = "";
        downloadBar.removeAttribute("value");
        try {
          const response = await fetch(job.video_url);
          if (!response.ok) throw new Error("دریافت فایل ناموفق بود (HTTP " + response.status + ").");
          const total = Number(response.headers.get("content-length") || 0);
          const chunks = [];
          let received = 0;
          if (!response.body) {
            const blob = await response.blob();
            chunks.push(new Uint8Array(await blob.arrayBuffer()));
            received = blob.size;
          } else {
            const reader = response.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value);
              received += value.byteLength;
              if (total > 0) {
                const percent = Math.min(100, Math.floor(received / total * 100));
                downloadBar.value = percent;
                downloadPercent.textContent = percent.toLocaleString("fa-IR") + "٪";
                downloadLabel.textContent = "در حال دانلود فایل ویدئو…";
              } else {
                downloadBar.removeAttribute("value");
                downloadPercent.textContent = (received / (1024 * 1024)).toFixed(1).replace(".", "٫") + " مگابایت";
                downloadLabel.textContent = "دریافت فایل ویدئو ادامه دارد…";
              }
            }
          }
          downloadLabel.textContent = "در حال آماده‌سازی فایل برای ذخیره…";
          const blob = new Blob(chunks, { type: response.headers.get("content-type") || "video/mp4" });
          const objectUrl = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = "lokal-ai-video.mp4";
          document.body.append(anchor);
          anchor.click();
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
          downloadBar.value = 100;
          downloadPercent.textContent = "۱۰۰٪";
          downloadLabel.textContent = "دانلود کامل شد؛ فایل برای ذخیره آماده است.";
        } catch (error) {
          downloadLabel.textContent = String(error?.message || "دانلود ویدئو ناموفق بود.");
        } finally {
          download.disabled = false;
        }
      });
      card.append(video, download, downloadProgress);
    } else if (job.status === "processing" && (job.download_stage === "downloading" || Number.isInteger(job.download_progress_percent))) {
      const progress = document.createElement("progress");
      progress.max = 100;
      progress.value = Number.isInteger(job.download_progress_percent) ? job.download_progress_percent : 0;
      const progressLabel = document.createElement("small");
      progressLabel.textContent = Number.isInteger(job.download_progress_percent)
        ? "دریافت فایل ویدئو: " + Number(job.download_progress_percent).toLocaleString("fa-IR") + "٪"
        : "در حال دریافت فایل ویدئو از موتور…";
      card.append(progress, progressLabel);
    } else if (job.status === "processing" && (job.status === "saving" || job.download_stage === "saving")) {
      const track = document.createElement("div");
      track.className = "video-indeterminate";
      const note = document.createElement("small");
      note.textContent = "دریافت کامل شد؛ در حال ذخیرهٔ امن در فضای خصوصی…";
      card.append(track, note);
    } else if (job.status === "processing" && Number.isInteger(job.progress_percent)) {
      const progress = document.createElement("progress");
      progress.max = 100;
      progress.value = job.progress_percent;
      const progressLabel = document.createElement("small");
      progressLabel.textContent = Number(job.progress_percent).toLocaleString("fa-IR") + "٪";
      card.append(progress, progressLabel);
    } else if (["queued", "submitting", "processing"].includes(job.status)) {
      const track = document.createElement("div");
      track.className = "video-indeterminate";
      track.setAttribute("aria-label", "در حال پردازش");
      card.append(track);
    }

    if (job.status === "submission_unknown") {
      const note = document.createElement("small");
      note.textContent = "درخواست جدید نفرست؛ ابتدا شناسهٔ درخواست باید با فهرست آلفا تطبیق داده شود.";
      card.append(note);
    }
    return card;
  };

  const loadHistory = async (session) => {
    if (!history) return;
    history.replaceChildren();
    const loading = document.createElement("div");
    loading.className = "empty";
    loading.textContent = "در حال دریافت تاریخچهٔ ویدئو…";
    history.append(loading);
    try {
      const result = await callArmexApi(session, "?action=alpha_video_history");
      history.replaceChildren();
      if (!Array.isArray(result.jobs) || !result.jobs.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "هنوز ویدئویی نساخته‌ای.";
        history.append(empty);
        return;
      }
      result.jobs.forEach((job) => history.append(renderCard(job)));
    } catch (error) {
      history.replaceChildren();
      const failed = document.createElement("div");
      failed.className = "empty";
      failed.textContent = String(error?.message || "تاریخچه ویدئو در دسترس نیست.");
      history.append(failed);
    }
  };

  const renderProgress = (job) => {
    if (!progressPanel) return;
    const active = ["queued", "submitting", "processing", "completed"].includes(job?.status);
    progressPanel.hidden = !active;
    if (!active) {
      if (outputPreview) outputPreview.hidden = true;
    if (outputEmpty) outputEmpty.hidden = false;
      if (outputEmpty) outputEmpty.hidden = false;
      return;
    }
    if (job.status === "completed" && job.video_url) {
      if (progressTitle) progressTitle.textContent = "ویدئو آماده است";
      if (progressDetail) progressDetail.textContent = "پیش‌نمایش ویدئوی ساخته‌شده در همین بخش آمادهٔ پخش است.";
      if (progressValue) progressValue.textContent = "۱۰۰٪";
      if (progressBar) {
        progressBar.classList.remove("indeterminate");
        progressBar.style.width = "100%";
      }
      if (outputVideo && outputVideo.src !== job.video_url) outputVideo.src = job.video_url;
      if (outputPreview) outputPreview.hidden = false;
      if (outputEmpty) outputEmpty.hidden = true;
      return;
    }
    if (outputPreview) outputPreview.hidden = true;
    let title = "Wan 2.2 در حال ساخت ویدئو";
    let detail = "درخواست در حال پردازش است؛ پس از آماده‌شدن فایل، آن را در فضای خصوصی ذخیره می‌کنیم.";
    let percent = null;
    if (job.download_stage === "downloading" || Number.isInteger(job.download_progress_percent)) {
      title = "در حال دریافت فایل ویدئو";
      detail = "فایل خروجی از موتور دریافت می‌شود.";
      percent = Number.isInteger(job.download_progress_percent) ? job.download_progress_percent : null;
    } else if (job.download_stage === "saving") {
      title = "در حال ذخیرهٔ ویدئو";
      detail = "دریافت فایل کامل شده و خروجی در فضای خصوصی حساب ذخیره می‌شود.";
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
    }
  };

  const pollJob = async (session, jobId) => {
    if (pollingJobId === jobId) return;
    pollingJobId = jobId;
    pollController?.abort();
    pollController = new AbortController();
    try {
      for (let attempt = 0; attempt < 330; attempt++) {
        if (pollController.signal.aborted) return;
        const result = await callArmexApi(session, "?action=alpha_video_status&job_id=" + encodeURIComponent(jobId));
        if (!result.success || !result.job) throw new Error(result.error || "وضعیت ویدئو دریافت نشد.");
        const job = result.job;
        renderProgress(job);
        const stage = job.download_stage === "downloading" ? "downloading" : job.download_stage === "saving" ? "saving" : job.status;
        setStatus(statusLabels[stage] || statusLabels[job.status] || "در حال پیگیری وضعیت ویدئو…");
        if (job.status === "completed") {
          try { localStorage.removeItem(PENDING_KEY); } catch {}
          if (progressPanel) progressPanel.hidden = true;
          await loadHistory(session);
          await loadWalletBalance(session);
          window.dispatchEvent(new CustomEvent("lokal:video-generation-completed", {
            detail: { job_id: job.id },
          }));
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
          await loadHistory(session);
          return;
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

  imageOpen?.addEventListener("click", () => {
    if (!input || imageOpen.disabled) return;
    input.click();
  });

  input?.addEventListener("change", () => {
    const file = input.files?.[0] || null;
    selectedFile = file;
    input.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size <= 0 || file.size > 20 * 1024 * 1024) {
      selectedFile = null;
      input.value = "";
      setImagePreview(null);
      setStatus("تصویر باید JPG، PNG یا WebP و حداکثر ۲۰ مگابایت باشد.", true);
      return;
    }
    uploadedReference = null;
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    setImagePreview(file);
    if (imageName) imageName.textContent = "در حال ارسال…";
    if (imageOpen) imageOpen.textContent = "در حال بارگذاری تصویر…";
    void uploadSelectedImage();
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit?.disabled) return;
    const text = prompt?.value?.trim() || "";
    const useCinematic = cinematic?.checked !== false;
    if (!text || text.length > 1800) return setStatus("توضیح حرکت باید بین ۱ تا ۱۸۰۰ نویسه باشد.", true);
    let pending = readPending();
    if (pending?.request_id && !pending?.job_id) {
      return setStatus("درخواست قبلی هنوز پاسخ قطعی ندارد؛ ارسال مجدد و رزرو اعتبار جدید مسدود است تا شناسهٔ قبلی با Alpha تطبیق داده شود.", true);
    }
    if (pending?.job_id) {
      return setStatus("یک درخواست ویدئو هنوز در حال پیگیری است؛ ابتدا وضعیت همان درخواست را مشخص کن.", true);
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
      }
      if (pending?.prompt && prompt && !prompt.value) prompt.value = pending.prompt;
      if (pending?.job_id) {
        // Opening the studio may only inspect an existing provider job; it must never enqueue or reserve again.
        void pollJob(session, pending.job_id);
      } else if (pending?.request_id) {
        setStatus("درخواست قبلی هنوز پاسخ قطعی ندارد؛ برای جلوگیری از کسر اعتبار دوباره، ارسال خودکار متوقف شده است. ابتدا درخواست با پشتیبانی Alpha تطبیق داده شود.", true);
      }
    } catch (error) {
      setStatus(String(error?.message || "برای استفاده از استودیوی ویدئو وارد حساب شو."), true);
    }
  });
}
