const formatBytes = (bytes) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  return (bytes / (1024 * 1024)).toLocaleString("fa-IR", { maximumFractionDigits: 1 }) + " مگابایت";
};

export function mountZharfVideoOutput(target, sourceUrl, { filename = "lokal-ai-zharf-video", onStatus = () => {} } = {}) {
  if (!target || typeof sourceUrl !== "string" || !sourceUrl.startsWith("https://")) return;
  target.replaceChildren();

  target.classList.add("zharf-video-output");
  const visual = document.createElement("div");
  visual.className = "video-output-download-visual zharf-video-output-visual";
  const video = document.createElement("video");
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = sourceUrl;
  video.classList.add("zharf-video-output-player");
  video.setAttribute("aria-label", "ویدئوی ساخته‌شده با ژرف");
  const overlay = document.createElement("div");
  overlay.className = "video-output-download-overlay";
  overlay.hidden = true;
  overlay.setAttribute("aria-label", "پیشرفت دریافت ویدئو از بالا به پایین");
  visual.append(video, overlay);

  const panel = document.createElement("div");
  panel.className = "video-output-download-panel";
  panel.hidden = true;
  panel.setAttribute("aria-live", "polite");
  const heading = document.createElement("div");
  heading.className = "video-output-download-heading";
  const title = document.createElement("strong");
  title.textContent = "در حال دانلود ویدئوی نهایی";
  const percentLabel = document.createElement("span");
  percentLabel.textContent = "۰٪";
  heading.append(title, percentLabel);
  const detail = document.createElement("p");
  detail.textContent = "فایل MP4 از فضای خصوصی LOKAL دریافت می‌شود.";
  panel.append(heading, detail);

  const actions = document.createElement("div");
  actions.className = "video-output-actions";
  const download = document.createElement("button");
  download.type = "button";
  download.className = "video-output-download";
  download.textContent = "↓";
  download.setAttribute("aria-label", "دانلود ویدئوی ژرف");
  download.title = "دانلود و نمایش روند دریافت";
  const hint = document.createElement("span");
  hint.className = "video-output-download-hint";
  hint.textContent = "دانلود و نمایش پیشرفت بصری";
  actions.append(download, hint);
  target.append(visual, panel, actions);

  let lastReveal = 0;
  let activeObjectUrl = "";
  const setReveal = (value) => {
    lastReveal = Math.max(lastReveal, Math.min(100, Math.max(0, value)));
    overlay.style.setProperty("--download-reveal", lastReveal + "%");
  };
  const setProgress = (received, total) => {
    if (total > 0) {
      const percent = Math.min(99, Math.floor(received / total * 100));
      setReveal(percent);
      percentLabel.textContent = percent.toLocaleString("fa-IR") + "٪";
      detail.textContent = "دریافت‌شده: " + formatBytes(received) + " از " + formatBytes(total);
    } else {
      detail.textContent = "دریافت‌شده: " + formatBytes(received) + " · حجم کل از سرور اعلام نشده است.";
    }
  };

  download.addEventListener("click", async () => {
    if (download.disabled) return;
    download.disabled = true;
    lastReveal = 0;
    setReveal(0);
    overlay.hidden = false;
    panel.hidden = false;
    title.textContent = "در حال دانلود ویدئوی نهایی";
    percentLabel.textContent = "۰٪";
    detail.textContent = "در حال برقراری اتصال امن به فایل ویدئو…";
    onStatus("در حال دریافت فایل ویدئو از فضای خصوصی LOKAL…");
    try {
      const response = await fetch(sourceUrl, { cache: "no-store" });
      if (response.status !== 200) throw new Error("دریافت کامل فایل ممکن نشد (HTTP " + response.status + ").");
      const mime = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!["video/mp4", "video/webm", "application/octet-stream"].includes(mime)) {
        throw new Error("سرور به‌جای فایل ویدئو، نوع محتوای نامعتبر برگرداند.");
      }
      if (response.headers.has("content-range")) throw new Error("سرور فقط بخشی از ویدئو را فرستاد؛ فایل ناقص ذخیره نشد.");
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
          setProgress(received, total);
        }
      } else {
        const blob = await response.blob();
        chunks.push(new Uint8Array(await blob.arrayBuffer()));
        received = blob.size;
        setProgress(received, total);
      }
      if (!received || (total > 0 && received !== total)) {
        throw new Error("دانلود کامل نشد؛ فایل ناقص ذخیره نشد.");
      }
      const fileType = mime === "video/webm" ? "video/webm" : "video/mp4";
      const blob = new Blob(chunks, { type: fileType });
      if (blob.size < 12) throw new Error("فایل دریافتی برای ویدئو بیش از حد کوتاه است.");
      const signature = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      const valid = fileType === "video/mp4"
        ? String.fromCharCode(...signature.slice(4, 8)) === "ftyp"
        : signature[0] === 0x1a && signature[1] === 0x45 && signature[2] === 0xdf && signature[3] === 0xa3;
      if (!valid) throw new Error("ساختار فایل ویدئویی معتبر نیست؛ فایل ذخیره نشد.");

      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = URL.createObjectURL(blob);
      video.src = activeObjectUrl;
      video.load();
      const anchor = document.createElement("a");
      anchor.href = activeObjectUrl;
      anchor.download = filename + (fileType === "video/webm" ? ".webm" : ".mp4");
      anchor.rel = "noopener";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();

      setReveal(100);
      overlay.hidden = true;
      percentLabel.textContent = "۱۰۰٪";
      title.textContent = "دانلود ویدئو کامل شد";
      detail.textContent = "فایل کامل و سالم دریافت شد؛ ویدئو برای پخش و ذخیره آماده است.";
      hint.textContent = "دانلود کامل شد · پخش از فایل دریافت‌شده";
      onStatus("دانلود کامل شد؛ فایل ویدئو با موفقیت دریافت و برای پخش آماده شد.");
    } catch (error) {
      title.textContent = "دانلود کامل نشد";
      detail.textContent = String(error?.message || "دریافت فایل ویدئو ناموفق بود.");
      onStatus(String(error?.message || "دانلود فایل ویدئو ناموفق بود."), true);
    } finally {
      download.disabled = false;
    }
  });
}
