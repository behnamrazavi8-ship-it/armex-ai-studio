const MODEL_LABEL = "Muse Image";
const STYLE_ID = "lokal-image-editor-styles";

export function initImageEditor({ supabase, callArmexApi, apiBaseUrl, apiKey }) {
  const main = document.querySelector("#workspace-app .main");
  if (!main || document.getElementById("page-image-editor")) return;
  const page = document.createElement("section");
  page.className = "page";
  page.id = "page-image-editor";
  page.innerHTML = `
    <div class="welcome"><div class="eyebrow">LOKAL AI · IMAGE EDITOR</div><h1>ویرایش هوشمند تصویر</h1>
      <p class="muted-copy">عکس را وارد کن، تغییر دلخواهت را توضیح بده و نسخه ویرایش‌شده را دریافت کن. موتور تا حد ممکن سوژه و جزئیات ناخواسته را حفظ می‌کند.</p></div>
    <div class="ie-shell">
      <div class="ie-topline"><div><strong>استودیوی ویرایش تصویر</strong><small>مدل‌های تجاری ژرف؛ بدون وابستگی به سهمیه روزانه Cloudflare</small></div>
        <div class="ie-quota"><span id="ie-quota-label">مدل‌های تجاری ژرف فعال‌اند</span></div></div>
      <div class="ie-grid">
        <div class="ie-input-panel">
          <label class="ie-label" for="ie-model">مدل ویرایش تصویر</label>
          <select id="ie-model" class="input ie-model-select">
            
            <option value="muse-image-edit" selected>Muse Image</option>
            <option value="seedream-v5-5-edit">Seedream V5.5 Edit</option>
            <option value="grok-imagine-edit">Grok Imagine Edit</option>
            <option value="gpt-image-2-5-sunburst-edit">GPT Image 2.5 Sunburst Edit</option>
            <option value="minimax-h3-image-edit">MiniMax H3 Image Edit</option>
          </select>
          <div class="ie-preserve" id="ie-model-price">در حال دریافت تعرفه زنده ژرف…</div>
          <label class="ie-label" for="ie-file">۱. تصاویر مرجع (حداکثر ۳ عکس)</label>
          <label class="ie-upload" id="ie-upload" for="ie-file"><input id="ie-file" type="file" accept="image/jpeg,image/png,image/webp" multiple>
            <span class="ie-upload-icon">＋</span><b>ارسال هم‌زمان تا ۳ تصویر</b><small>JPG، PNG یا WebP · انتخاب چند عکس در یک مرحله</small>
            <div id="ie-source-preview" class="ie-source-previews" hidden></div></label>
          <label class="ie-label" for="ie-prompt">۲. دقیقاً چه تغییری می‌خواهی؟</label>
          <textarea id="ie-prompt" class="textarea ie-prompt" maxlength="1600" placeholder="مثلاً: پس‌زمینه را کاملاً سفید کن، نور و سایه طبیعی بماند و تمام جزئیات سوژه بدون تغییر حفظ شود."></textarea>
          <div class="ie-preserve">راهنما: فقط تغییر موردنظر را بنویس و مشخص کن چه چیزهایی باید بدون تغییر بمانند.</div>
          <button class="btn ie-submit" id="ie-submit" type="button" disabled>در حال استعلام تعرفه…</button>
          <p class="ie-status" id="ie-status" role="status" aria-live="polite">برای شروع تا سه تصویر انتخاب کن.</p>
          <div class="ie-progress" id="ie-progress" hidden role="status" aria-live="polite"><div class="lokal-processing-frame"><video class="lokal-processing-clip" src="https://github.com/user-attachments/assets/c4695850-b11d-48bf-83b2-c5623c49517e" autoplay muted loop playsinline preload="auto" aria-hidden="true"></video></div><div class="lokal-processing-track" aria-hidden="true"><i></i></div></div>
        </div>
        <div class="ie-result-panel">
          <div class="ie-label">۳. نتیجه و مقایسه</div>
          <div class="ie-comparison" id="ie-comparison"><div class="ie-empty"><span>✧</span><b>نتیجه ویرایش اینجا نمایش داده می‌شود</b><small>تصویر اصلی و خروجی را کنار هم مقایسه کن.</small></div></div>
          <div class="ie-result-actions" id="ie-result-actions" hidden>
            <button class="btn btn-ghost btn-small" id="ie-download" type="button">دانلود تصویر نهایی</button>
            <button class="btn btn-ghost btn-small" id="ie-next-stage" type="button">ویرایش مرحله بعد با همین خروجی</button>
          </div>
        </div>
      </div>
      <div class="ie-history-wrap"><div class="ie-history-head"><strong>تاریخچه ویرایش‌ها</strong><button class="btn btn-ghost btn-small" id="ie-refresh-history" type="button">به‌روزرسانی</button></div><div class="ie-history" id="ie-history"><small>تاریخچه پس از ورود بارگذاری می‌شود.</small></div></div>
      <small class="ie-footnote" id="ie-model-footnote">مدل فعال: ${MODEL_LABEL} · تعرفه پیش از ثبت درخواست نمایش داده می‌شود.</small>
    </div>`;
  main.append(page);

  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #page-image-editor{color:#e9f5f7}
      #page-image-editor .ie-shell{border:1px solid #24404a;border-radius:22px;padding:20px;background:linear-gradient(145deg,#0c151b,#0a1015 65%,#0b171b);box-shadow:0 18px 50px #0005}
      #page-image-editor .ie-topline,#page-image-editor .ie-history-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px}
      #page-image-editor .ie-topline strong,#page-image-editor .ie-history-head strong{display:block;font-size:14px}
      #page-image-editor .ie-topline small{display:block;color:#8ba2aa;font-size:10px;margin-top:5px}
      #page-image-editor .ie-quota{width:min(240px,45%);font-size:10px;color:#9dc1c9;text-align:left}
      #page-image-editor .ie-meter{height:6px;background:#1a2a31;border-radius:9px;margin-top:7px;overflow:hidden}
      #page-image-editor .ie-meter i{display:block;height:100%;width:0;background:linear-gradient(90deg,#20b8d5,#69e5c2);border-radius:9px;transition:width .25s}
      #page-image-editor .ie-grid{display:grid;grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr);gap:18px}
      #page-image-editor .ie-input-panel,#page-image-editor .ie-result-panel{min-width:0;border:1px solid #1c343e;border-radius:16px;padding:16px;background:#0b1319}
      #page-image-editor .ie-label{display:block;font-size:11px;font-weight:700;color:#d5edf1;margin:0 0 10px}
      #page-image-editor .ie-upload{position:relative;display:flex;min-height:190px;flex-direction:column;align-items:center;justify-content:center;gap:7px;border:1px dashed #3b6875;border-radius:14px;background:#0e1c23;cursor:pointer;overflow:hidden;text-align:center;padding:12px;margin-bottom:18px}
      #page-image-editor .ie-upload input{position:absolute;width:1px;height:1px;opacity:0}
      #page-image-editor .ie-upload-icon{font-size:28px;color:#62d9d0}
      #page-image-editor .ie-upload b{font-size:12px}
      #page-image-editor .ie-upload small{font-size:9px;color:#829ba4}
      #page-image-editor .ie-source-previews{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;width:100%;max-width:100%}
      #page-image-editor .ie-source-thumb{position:relative;min-width:0;border:1px solid #28434d;border-radius:10px;padding:4px;background:#071015}
      #page-image-editor .ie-source-thumb img{display:block;width:100%;height:105px;object-fit:contain;border-radius:7px}
      #page-image-editor .ie-remove-source{position:absolute;top:7px;left:7px;display:grid;place-items:center;width:25px;height:25px;border:1px solid #f08a8a;border-radius:50%;background:#351b20;color:#fff;font-size:16px;line-height:1;cursor:pointer;box-shadow:0 2px 8px #0008}
      #page-image-editor .ie-remove-source:focus-visible{outline:2px solid #fff;outline-offset:2px}
      #page-image-editor .ie-prompt{min-height:125px;resize:vertical;background:#101d23;border-color:#29434b;color:#e7f3f4}
      #page-image-editor .ie-preserve{font-size:9px;line-height:1.9;color:#88a6af;margin:7px 0 13px}
      #page-image-editor .ie-submit{width:100%;background:linear-gradient(100deg,#087f91,#116c73);border:1px solid #2b9aa5;color:#fff}
      #page-image-editor .ie-submit:disabled{opacity:.45;cursor:not-allowed}
      #page-image-editor .ie-status{font-size:10px;line-height:1.9;color:#9bb9c1;min-height:24px;margin:10px 0 0}
      #page-image-editor .ie-progress{margin-top:12px;padding:13px;border:1px solid #28536a;border-radius:13px;background:linear-gradient(135deg,#10242e,#0b1720)}
      #page-image-editor .ie-progress .lokal-processing-frame{width:100%;height:min(68vh,680px);min-height:320px;aspect-ratio:4/5;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:radial-gradient(ellipse at 50% 42%,#d8b3bf 0%,#b9a9b8 48%,#24333d 100%)}
      #page-image-editor .ie-progress .lokal-processing-frame video{display:block;width:100%;height:100%;object-fit:contain;object-position:center;background:transparent}
      @media(min-width:900px){#page-image-editor .ie-progress .lokal-processing-frame{height:min(72vh,720px);max-width:900px;margin-inline:auto}}
      #page-image-editor .ie-progress .lokal-processing-track{height:6px;margin-top:9px;border-radius:99px;background:#1a3039;overflow:hidden}
      #page-image-editor .ie-progress .lokal-processing-track i{display:block;width:38%;height:100%;border-radius:99px;background:linear-gradient(90deg,#29d9ad,#48b7f2,#f0c98c);animation:ie-clip-progress 1.25s ease-in-out infinite}
      @keyframes ie-clip-progress{0%{transform:translateX(0)}100%{transform:translateX(265%)}}
      #page-image-editor .ie-progress[hidden]{display:none}
      #page-image-editor .ie-progress-head{display:flex;justify-content:space-between;gap:10px;font-size:10px;color:#e5f7f5;margin-bottom:10px}
      #page-image-editor .ie-progress-head small,#page-image-editor .ie-progress-note{color:#94b6bf;font-size:9px}
      #page-image-editor .ie-progress-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
      #page-image-editor .ie-progress-steps span{padding:8px 4px;border:1px solid #29414b;border-radius:8px;background:#08141b;color:#829ba1;text-align:center;font-size:8px;line-height:1.6}
      #page-image-editor .ie-progress-steps span.active{border-color:#3aabd0;background:#12303b;color:#e9fbff}
      #page-image-editor .ie-progress-steps span.done{border-color:#267e69;background:#102a25;color:#b9f4dc}
      #page-image-editor .ie-progress-track{height:6px;margin-top:10px;border-radius:20px;background:#1b3039;overflow:hidden}
      #page-image-editor .ie-progress-track i{display:block;height:100%;width:0;background:linear-gradient(90deg,#29d9ad,#48b7f2);transition:width .3s}
      #page-image-editor .ie-progress.is-busy .ie-progress-track i{width:55%;background:linear-gradient(90deg,#29d9ad,#48b7f2,#29d9ad);background-size:200% 100%;animation:ie-progress-flow 1.5s linear infinite}
      @keyframes ie-progress-flow{to{background-position:-200% 0}}
      #page-image-editor .ie-progress-note{display:block;margin-top:9px;line-height:1.8}
      #page-image-editor .ie-comparison{min-height:355px;display:grid;grid-template-columns:1fr 1fr;gap:9px}
      #page-image-editor .ie-comparison figure{margin:0;min-width:0;border:1px solid #20343d;border-radius:12px;overflow:hidden;background:#0b171c}
      #page-image-editor .ie-comparison figure img{display:block;width:100%;height:300px;object-fit:contain;background:#071015}
      #page-image-editor .ie-comparison figcaption{padding:9px;font-size:10px;color:#a8c3ca;text-align:center}
      #page-image-editor .ie-empty{grid-column:1/-1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;border:1px dashed #29434b;border-radius:14px;color:#8ba4ac;text-align:center;padding:25px}
      #page-image-editor .ie-empty span{font-size:34px;color:#4ac7c9}
      #page-image-editor .ie-empty b{font-size:12px}
      #page-image-editor .ie-empty small{font-size:9px}
      #page-image-editor .ie-result-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
      #page-image-editor .ie-history-wrap{border-top:1px solid #1d343c;margin-top:20px;padding-top:18px}
      #page-image-editor .ie-history{display:grid;grid-template-columns:repeat(auto-fill,minmax(115px,1fr));gap:10px}
      #page-image-editor .ie-history-card{border:1px solid #203a44;border-radius:11px;background:#0b151b;padding:7px;color:#d8e9ec;cursor:pointer;text-align:right}
      #page-image-editor .ie-history-card img{width:100%;height:90px;object-fit:cover;border-radius:7px;background:#071015}
      #page-image-editor .ie-history-card small{display:block;font-size:9px;line-height:1.6;color:#9bb4bb;margin-top:6px;max-height:42px;overflow:hidden}
      #page-image-editor .ie-footnote{display:block;color:#76919a;font-size:9px;line-height:1.9;margin-top:15px}
      @media(max-width:800px){#page-image-editor .ie-grid{grid-template-columns:1fr}#page-image-editor .ie-comparison{min-height:240px}#page-image-editor .ie-comparison figure img{height:210px}}
      @media(max-width:430px){#page-image-editor .ie-shell{padding:12px}#page-image-editor .ie-topline{align-items:flex-start;flex-direction:column}#page-image-editor .ie-quota{width:100%;text-align:right}#page-image-editor .ie-input-panel,#page-image-editor .ie-result-panel{padding:11px}#page-image-editor .ie-comparison{grid-template-columns:1fr 1fr;gap:6px}#page-image-editor .ie-comparison figure img{height:165px}}
    `;
    document.head.append(style);
  }

  const $ = (id) => document.getElementById(id);
  const fileInput = $("ie-file"), sourcePreview = $("ie-source-preview"), promptInput = $("ie-prompt"), modelSelect = $("ie-model"), modelPrice = $("ie-model-price"), modelFootnote = $("ie-model-footnote");
  const submit = $("ie-submit"), status = $("ie-status"), quotaLabel = $("ie-quota-label");
  const progress = $("ie-progress"), progressStage = $("ie-progress-stage"), progressFill = $("ie-progress-fill"), progressNote = $("ie-progress-note");
  const setProgress = () => {
    if (!progress) return;
    progress.hidden = false;
    const video = progress.querySelector("video");
    if (video && video.paused) { const playback = video.play(); if (playback?.catch) playback.catch(() => {}); }
  };
  const hideProgress = () => {
    if (!progress) return;
    progress.hidden = true;
    const video = progress.querySelector("video");
    if (video) { video.pause(); try { video.currentTime = 0; } catch {} }
  };
  const meter = $("ie-quota-meter"), comparison = $("ie-comparison"), actions = $("ie-result-actions");
  let selectedFiles = [], currentOutputUrl = "", currentOutputUrls = [], currentInputUrls = [], activeJob = false;
  let hasSession = false;

  const getSession = async () => (await supabase.auth.getSession()).data.session;
  // Upload reference bytes directly to the authenticated Supabase Edge Function.
  // This deliberately bypasses the Cloudflare Pages streaming proxy: create_conversation
  // succeeds through that proxy, but the raw File upload can fail before reaching Supabase.
  const callImageUploadApi = async (session, path, file) => {
    const baseUrl = String(apiBaseUrl || "").replace(/\/+$/, "");
    const publishableKey = String(apiKey || "");
    if (!baseUrl || !publishableKey || !session?.access_token) {
      throw new Error("تنظیمات اتصال امن انتقال تصویر کامل نیست؛ هیچ درخواست ویرایش پولی ارسال نشد.");
    }
    let response;
    try {
      response = await fetch(baseUrl + "/functions/v1/armex-api" + path, {
        method: "POST",
        headers: {
          apikey: publishableKey,
          Authorization: "Bearer " + session.access_token,
          "Content-Type": file.type || "application/octet-stream",
          Accept: "application/json",
        },
        body: file,
        signal: AbortSignal.timeout(150000),
      });
    } catch (error) {
      const wrapped = new Error("ارتباط مستقیم با سرویس امن انتقال تصویر قطع شد؛ هنوز درخواست ویرایش پولی ثبت نشده است. دوباره تلاش کن.");
      wrapped.cause = error;
      throw wrapped;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || ("HTTP " + response.status));
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  };
  const editPendingKey = (userId) => "lokal_image_edit_pending_v1:" + userId;
  const isValidEditRequestId = (value) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  const createEditRequestId = () => {
    const cryptoApi = window.crypto || globalThis.crypto;
    let value = "";
    // Some Android WebViews expose randomUUID but throw when it is invoked.
    // Treat that as a capability failure and fall back to getRandomValues.
    try {
      if (typeof cryptoApi?.randomUUID === "function") value = cryptoApi.randomUUID();
    } catch { /* use the secure random-bytes fallback below */ }
    if (!isValidEditRequestId(value)) {
      if (typeof cryptoApi?.getRandomValues !== "function") {
        throw new Error("مرورگر فعلی قابلیت تولید شناسه امن را در این صفحه فعال نکرده است؛ هیچ درخواستی ارسال نشد. صفحه را در مرورگر به‌روز و در نشانی HTTPS باز کن.");
      }
      try {
        const bytes = new Uint8Array(16);
        cryptoApi.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        value = hex.slice(0,8) + "-" + hex.slice(8,12) + "-" + hex.slice(12,16) + "-" + hex.slice(16,20) + "-" + hex.slice(20);
      } catch {
        throw new Error("مرورگر نتوانست شناسه تصادفی امن بسازد؛ هیچ درخواستی ارسال نشد.");
      }
    }
    if (!isValidEditRequestId(value)) throw new Error("شناسه تولیدشده معتبر نبود؛ هیچ درخواستی ارسال نشد.");
    return value;
  };
  const readPendingEdit = (userId) => {
    const key = editPendingKey(userId);
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      if (!value || typeof value !== "object") return null;
      if (!isValidEditRequestId(value.request_id)) {
        localStorage.removeItem(key);
        return null;
      }
      return value;
    } catch {
      try { localStorage.removeItem(key); } catch {}
      return null;
    }
  };
  const savePendingEdit = (userId, value) => {
    try { localStorage.setItem(editPendingKey(userId), JSON.stringify(value)); } catch {}
  };
  const clearPendingEdit = (userId) => {
    try { localStorage.removeItem(editPendingKey(userId)); } catch {}
  };
  const say = (message, bad = false) => { status.textContent = message; status.style.color = bad ? "#ff9c9c" : "#9bb9c1"; };
  const updateQuota = async () => {
    const session = await getSession();
    hasSession = Boolean(session);
    if (quotaLabel) quotaLabel.textContent = session
      ? "مدل‌های تجاری ژرف فعال‌اند؛ سهمیه روزانه Cloudflare اعمال نمی‌شود."
      : "برای استفاده از ویرایشگر وارد حساب شو";
    if (meter) meter.style.width = "0%";
    refreshButton();
  };
  let liveEditQuote = null;
  let quoteSequence = 0;
  let quotedModel = "";
  let quotedInputCount = 0;
  const EDIT_MODEL_LABELS = {
    "muse-image-edit": "Muse Image",
    "seedream-v5-5-edit": "Seedream V5.5 Edit",
    "grok-imagine-edit": "Grok Imagine Edit",
    "gpt-image-2-5-sunburst-edit": "GPT Image 2.5 Sunburst Edit",
    "minimax-h3-image-edit": "MiniMax H3 Image Edit",
  };
  const formatToman = (value) => Number(value).toLocaleString("fa-IR");
  const updateSelectedModel = async () => {
    const sequence = ++quoteSequence;
    const model = modelSelect?.value || "muse-image-edit";
    const inputCount = Math.max(1, selectedFiles.length);
    quotedModel = "";
    quotedInputCount = 0;
    liveEditQuote = null;
    if (modelPrice) modelPrice.textContent = "در حال دریافت تعرفه زنده ژرف…";
    if (submit) submit.textContent = "در حال استعلام تعرفه…";
    refreshButton();
    try {
      const session = await getSession();
      if (!session) throw new Error("برای مشاهده تعرفه زنده وارد حساب شو.");
      const quote = await callArmexApi(session, "", {
        action: "zharf_image_edit_quote", model, input_count: inputCount,
      });
      if (sequence !== quoteSequence) return;
      if (!quote?.success || !Number.isFinite(Number(quote.price_toman))) {
        throw new Error(quote?.error || "تعرفه زنده این مدل در دسترس نیست.");
      }
      liveEditQuote = Number(quote.price_toman);
      quotedModel = model;
      quotedInputCount = inputCount;
      if (modelPrice) modelPrice.textContent = "هزینه نهایی با " + inputCount + " تصویر مرجع: " + formatToman(liveEditQuote) + " تومان.";
      if (submit) submit.textContent = "شروع ویرایش · " + formatToman(liveEditQuote) + " تومان";
      if (modelFootnote) modelFootnote.textContent = "مدل فعال: " + (EDIT_MODEL_LABELS[model] || MODEL_LABEL) + " · تعرفه زنده ژرف با حاشیه مصوب ۵٬۰۰۰ تومان.";
    } catch (error) {
      if (sequence !== quoteSequence) return;
      if (modelPrice) modelPrice.textContent = error?.message || "تعرفه زنده قابل دریافت نیست.";
      if (submit) submit.textContent = "تعرفه در دسترس نیست";
    }
    refreshButton();
  };
  const refreshButton = () => {
    const currentModel = modelSelect?.value || "muse-image-edit";
    const currentCount = Math.max(1, selectedFiles.length);
    submit.disabled = !hasSession || activeJob || !selectedFiles.length || !promptInput.value.trim() ||
      !liveEditQuote || quotedModel !== currentModel || quotedInputCount !== currentCount;
  };
  modelSelect?.addEventListener("change", updateSelectedModel);
  const makePreview = (files) => {
    currentInputUrls.forEach((url) => URL.revokeObjectURL(url));
    currentInputUrls = files.map((file) => URL.createObjectURL(file));
    sourcePreview.innerHTML = "";
    files.forEach((file, index) => {
      const thumb = document.createElement("div"); thumb.className = "ie-source-thumb";
      const img = document.createElement("img");
      img.src = currentInputUrls[index]; img.alt = "تصویر مرجع " + (index + 1);
      img.title = file.name || ("تصویر " + (index + 1));
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "ie-remove-source";
      remove.textContent = "×"; remove.title = "حذف این تصویر";
      remove.setAttribute("aria-label", "حذف تصویر شماره " + (index + 1));
      remove.addEventListener("click", (event) => {
        event.preventDefault(); event.stopPropagation();
        if (activeJob) return;
        const [removedUrl] = currentInputUrls.splice(index, 1);
        if (removedUrl) URL.revokeObjectURL(removedUrl);
        selectedFiles.splice(index, 1);
        fileInput.value = "";
        makePreview(selectedFiles);
        say(selectedFiles.length
          ? "تصویر انتخاب‌شده حذف شد؛ " + selectedFiles.length + " تصویر باقی مانده است."
          : "همه تصاویر حذف شدند. می‌توانی تصاویر دیگری انتخاب کنی.");
        refreshButton();
      });
      thumb.append(img, remove); sourcePreview.append(thumb);
    });
    sourcePreview.hidden = !files.length;
    $("ie-upload").querySelector(".ie-upload-icon").hidden = files.length > 0;
    $("ie-upload").querySelector("b").textContent = files.length ? (files.length + " تصویر انتخاب شد · برای جایگزینی دوباره انتخاب کن") : "ارسال هم‌زمان تا ۳ تصویر";
    updateSelectedModel();
  };
  let editorConversationId = null;
  const ensureEditorConversation = async (session) => {
    if (editorConversationId) return editorConversationId;
    const created = await callArmexApi(session, "", { action: "create_conversation", title: "استودیوی ویرایش تصویر" });
    if (created.success !== true || !created.conversation?.id) {
      throw new Error("ساخت فضای امن بارگذاری تصاویر ناموفق بود.");
    }
    editorConversationId = created.conversation.id;
    return editorConversationId;
  };
  const uploadEditorImages = async (session) => {
    const conversationId = await ensureEditorConversation(session);
    const attachments = [];
    for (let index = 0; index < selectedFiles.length; index++) {
      const file = selectedFiles[index];
      if (file.size <= 0 || file.size > 20 * 1024 * 1024) {
        throw new Error("حجم تصویر شماره " + (index + 1) + " باید حداکثر ۲۰ مگابایت باشد.");
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("فرمت تصویر شماره " + (index + 1) + " پشتیبانی نمی‌شود.");
      }

      say("در حال انتقال امن تصویر " + (index + 1) + " از " + selectedFiles.length + "…");
      const params = new URLSearchParams({
        action: "chat_media_upload",
        conversation_id: conversationId,
        mime_type: file.type,
        filename: file.name || ("image-" + (index + 1)),
        size_bytes: String(file.size),
      });

      // Send raw bytes directly to the authenticated Edge Function. Avoid the
      // Pages proxy for large File bodies; other JSON API calls still use callArmexApi.
      const uploaded = await callImageUploadApi(
        session, "?" + params.toString(), file,
      );
      if (uploaded.success !== true || !uploaded.attachment?.id ||
          uploaded.attachment.status !== "ready") {
        throw new Error("انتقال یا تأیید تصویر شماره " + (index + 1) + " کامل نشد.");
      }
      attachments.push(uploaded.attachment);
    }
    return { conversationId, attachments };
  };
  const showComparison = (inputUrls, outputUrls, processingMode = "independent") => {
    comparison.innerHTML = "";
    const inputs = (Array.isArray(inputUrls) ? inputUrls : [inputUrls]).filter(Boolean);
    const outputs = (Array.isArray(outputUrls) ? outputUrls : [outputUrls]).filter(Boolean);
    const addFigure = (host, url, label) => {
      const figure = document.createElement("figure"), img = document.createElement("img"), caption = document.createElement("figcaption");
      img.src = url; img.alt = label; caption.textContent = label;
      figure.append(img, caption); host.append(figure);
    };
    if (processingMode === "composite" && outputs.length === 1 && inputs.length > 1) {
      const pair = document.createElement("div");
      pair.className = "ie-output-pair ie-composite-pair";
      pair.style.display = "grid"; pair.style.gridTemplateColumns = "minmax(0,1fr) minmax(0,1fr)";
      pair.style.gap = "8px"; pair.style.gridColumn = "1 / -1";
      const sources = document.createElement("div");
      sources.style.display = "grid";
      sources.style.gridTemplateColumns = "repeat(" + Math.min(inputs.length, 3) + ",minmax(0,1fr))";
      sources.style.gap = "6px";
      inputs.forEach((url, index) => addFigure(sources, url, "تصویر مرجع " + (index + 1)));
      pair.append(sources);
      addFigure(pair, outputs[0], "خروجی ترکیبی");
      comparison.append(pair);
    } else {
      outputs.forEach((outputUrl, index) => {
        const pair = document.createElement("div");
        pair.className = "ie-output-pair";
        pair.style.display = "grid"; pair.style.gridTemplateColumns = "1fr 1fr"; pair.style.gap = "8px";
        pair.style.gridColumn = "1 / -1";
        addFigure(pair, inputs[index] || inputs[0] || outputUrl, "تصویر مرجع " + (index + 1));
        addFigure(pair, outputUrl, "خروجی مستقل " + (index + 1));
        comparison.append(pair);
      });
    }
    if (!outputs.length) comparison.innerHTML = '<div class="ie-empty"><b>خروجی هنوز آماده نیست.</b></div>';
  };
  const loadHistory = async () => {
    const session = await getSession(); if (!session) return;
    const host = $("ie-history"); host.innerHTML = "<small>در حال بارگذاری…</small>";
    try {
      const result = await callArmexApi(session, "?action=image_edits");
      host.innerHTML = "";
      const completed = (result.edits || []).filter((item) => item.status === "completed" && (item.image_urls?.length || item.image_url));
      if (!completed.length) { host.innerHTML = "<small>هنوز ویرایشی ثبت نشده است.</small>"; return; }
      for (const item of completed) {
        const card = document.createElement("button"); card.type = "button"; card.className = "ie-history-card";
        const img = document.createElement("img"); img.src = item.image_urls?.[0] || item.image_url; img.alt = "خروجی ویرایش";
        const text = document.createElement("small"); text.textContent = item.prompt;
        card.append(img, text); card.addEventListener("click", async () => {
          const outputUrls = (Array.isArray(item.image_urls) ? item.image_urls : [item.image_url]).filter(Boolean);
          const blobs = await Promise.all(outputUrls.map(async (url) => {
            const response = await fetch(url);
            if (!response.ok) throw new Error("دریافت خروجی تاریخچه ناموفق بود.");
            return response.blob();
          }));
          selectedFiles = blobs.map((blob, index) => new File([blob], "lokal-edit-stage-" + (index + 1) + ".jpg", { type: blob.type || "image/jpeg" }));
          makePreview(selectedFiles);
          showComparison(item.input_urls?.length ? item.input_urls : [item.input_url || outputUrls[0]], outputUrls, item.processing_mode);
          currentOutputUrls = outputUrls; currentOutputUrl = outputUrls[0] || "";
          actions.hidden = false; refreshButton();
          say(outputUrls.length > 1 ? outputUrls.length + " خروجی مستقل تاریخچه برای مرحله بعد انتخاب شد." : "خروجی تاریخچه برای مرحله بعد انتخاب شد.");
        });
        host.append(card);
      }
    } catch (error) { host.textContent = error.message || "تاریخچه در دسترس نیست."; }
  };
  const pollJob = async (session, jobId, inputUrls) => {
    setProgress(2, "درخواست در صف قرار گرفته؛ مدل تجاری ژرف در حال ویرایش تصویر است…");
    const started = Date.now();
    while (Date.now() - started < 240000) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const result = await callArmexApi(session, "?action=image_edit_status&job_id=" + encodeURIComponent(jobId));
      const job = result.job;
      const outputUrls = (Array.isArray(job.image_urls) ? job.image_urls : [job.image_url]).filter(Boolean);
      if (job.status === "completed" && outputUrls.length) {
        setProgress(3, "ویرایش تمام شد؛ در حال نمایش خروجی و تازه‌سازی تاریخچه…");
        currentOutputUrls = outputUrls; currentOutputUrl = outputUrls[0];
        const freshInputUrls = (Array.isArray(job.input_urls) ? job.input_urls : []).filter(Boolean);
        showComparison(freshInputUrls.length ? freshInputUrls : inputUrls, outputUrls, job.processing_mode); actions.hidden = false;
        clearPendingEdit(session.user.id);
        const expected = job.processing_mode === "composite" ? 1 : inputUrls.length;
        const countNote = outputUrls.length === 1 && inputUrls.length > 1
          ? "هر سه تصویر در یک خروجی ترکیبی نمایش داده شدند."
          : outputUrls.length + " خروجی مستقل برای " + inputUrls.length + " تصویر ذخیره شد.";
        say(outputUrls.length === expected
          ? "ویرایش با موفقیت انجام شد؛ " + countNote
          : "سرور " + outputUrls.length + " خروجی از " + expected + " خروجی مورد انتظار برگرداند؛ موارد موجود نمایش داده شدند و این درخواست را دوباره ارسال نکن.");
        await loadHistory(); await updateQuota(); hideProgress(); return;
      }
      if (job.status === "failed") {
        hideProgress(); clearPendingEdit(session.user.id);
        throw new Error("ویرایش انجام نشد. " + (job.error_code || "لطفاً با پرامپت کوتاه‌تر دوباره تلاش کن."));
      }
      if (job.error_code && /provider_submission_unknown|submission_transport_unknown|provider_output_unverified|private_storage_failed|completion_not_confirmed|stale_submission_no_provider_job_id/.test(String(job.error_code))) {
        hideProgress();
        say("پاسخ قطعی از ژرف دریافت نشد؛ وضعیت همان درخواست نگه داشته شده و اعتبار رزروشده حفظ می‌شود. درخواست تازه‌ای نساز. کد: " + job.error_code, true);
        return null;
      }
      setProgress(2, job.status === "processing" ? "مدل در حال ویرایش تصویر است…" : "درخواست در صف پردازش قرار دارد…");
      say(job.status === "processing" ? "مدل در حال ویرایش تصویر است…" : "درخواست در صف پردازش قرار دارد…");
    }
    throw new Error("پردازش هنوز تمام نشده است؛ می‌توانی چند لحظه بعد تاریخچه را به‌روزرسانی کنی.");
  };

  const resumePendingEdit = async (sessionArg = null, pendingArg = null) => {
    if (activeJob) return false;
    const session = sessionArg || await getSession();
    if (!session) return false;
    const pending = pendingArg || readPendingEdit(session.user.id);
    if (!pending) return false;
    if (!isValidEditRequestId(pending.request_id)) {
      clearPendingEdit(session.user.id);
      hideProgress();
      say("شناسه ذخیره‌شده درخواست قبلی معتبر نیست؛ پاک شد و هیچ درخواست تازه‌ای ارسال نشد. برای شروع دوباره، دکمه ویرایش را یک بار دیگر بزن.", true);
      return true;
    }
    activeJob = true; fileInput.disabled = true; promptInput.disabled = true; refreshButton();
    try {
      promptInput.value = String(pending.prompt || promptInput.value || "");
      if (modelSelect && pending.model && [...modelSelect.options].some((option) => option.value === pending.model)) {
        modelSelect.value = pending.model;
        updateSelectedModel();
      }
      setProgress(2, "در حال بازیابی همان درخواست ویرایش قبلی…");
      say("درخواست قبلی پیدا شد؛ برای جلوگیری از هزینه تکراری همان درخواست را پیگیری می‌کنم.");
      let jobId = String(pending.job_id || "");
      if (!jobId) {
        const result = await callArmexApi(session, "", {
          action: pending.paid ? "zharf_image_edit" : "edit_image",
          request_id: pending.request_id, prompt: pending.prompt,
          model: pending.paid ? pending.model : undefined,
          conversation_id: pending.conversation_id,
          attachment_ids: Array.isArray(pending.attachment_ids) ? pending.attachment_ids : [],
          // Paid recovery is lookup-only. It must never recreate a missing job
          // from stale localStorage data or silently submit to Zharf again.
          recovery_check: pending.paid === true,
        });
        if (pending.paid && result.request_not_found === true) {
          clearPendingEdit(session.user.id);
          hideProgress();
          say("درخواست قبلی در سرور ثبت نشده است و هیچ درخواست تازه‌ای ارسال نشد. تصاویر را دوباره انتخاب کن تا بتوانی آگاهانه شروع کنی.", true);
          return true;
        }
        if (result.job?.id) {
          jobId = String(result.job.id);
          pending.job_id = jobId;
          savePendingEdit(session.user.id, pending);
        }
        if (!result.success || !jobId) throw new Error(result.error || "بازیابی شناسه درخواست ویرایش ناموفق بود.");
      }
      await pollJob(session, jobId, []);
      return true;
    } catch (error) {
      hideProgress();
      const message = String(error?.message || "");
      if (/شناسه درخواست ویرایش معتبر نیست|شناسه درخواست معتبر نیست/i.test(message)) {
        // The API rejects malformed UUIDs before creating or reserving a job.
        // Clearing this local marker is safe and prevents it blocking all future models.
        clearPendingEdit(session.user.id);
        say("سرور شناسه درخواست قبلی را پیش از ثبت یا رزرو رد کرد؛ نشانگر معیوب پاک شد. هیچ درخواست پولی تازه‌ای ارسال نشده است. حالا می‌توانی دوباره تلاش کنی.", true);
        return true;
      }
      say("درخواست قبلی هنوز تعیین‌تکلیف نشده است؛ شناسه آن حفظ شده و درخواست تازه‌ای ارسال نمی‌شود. " + message, true);
      return false;
    } finally {
      activeJob = false; fileInput.disabled = false; promptInput.disabled = false; refreshButton();
    }
  };

  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files || []);
    if (files.length > 3) {
      fileInput.value = ""; selectedFiles = []; makePreview(selectedFiles);
      say("حداکثر سه تصویر را می‌توانی هم‌زمان انتخاب کنی.", true); refreshButton(); return;
    }
    const invalid = files.find((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type));
    if (invalid) {
      fileInput.value = ""; selectedFiles = []; makePreview(selectedFiles);
      say("فقط تصاویر JPG، PNG و WebP پشتیبانی می‌شوند.", true); refreshButton(); return;
    }
    selectedFiles = files; actions.hidden = true; currentOutputUrl = ""; currentOutputUrls = [];
    makePreview(selectedFiles);
    say(files.length ? (files.length + " تصویر آماده است. دستور ویرایش را بنویس.") : "برای شروع تا سه تصویر انتخاب کن.");
    updateSelectedModel();
  });
  promptInput.addEventListener("input", refreshButton);
  updateSelectedModel();
  submit.addEventListener("click", async () => {
    if (activeJob) return;
    const session = await getSession();
    if (!session) { say("برای استفاده از ویرایشگر ابتدا وارد حساب شو.", true); return; }
    const prompt = promptInput.value.trim();
    if (!selectedFiles.length || !prompt) return;
    const existingPending = readPendingEdit(session.user.id);
    if (existingPending) {
      await resumePendingEdit(session, existingPending);
      return;
    }
    activeJob = true; fileInput.disabled = true; promptInput.disabled = true;
    refreshButton(); actions.hidden = true; setProgress(1, "در حال آماده‌سازی و بارگذاری امن " + selectedFiles.length + " تصویر…"); say("در حال آماده‌سازی امن " + selectedFiles.length + " تصویر…");
    try {
      const { conversationId, attachments } = await uploadEditorImages(session);
      setProgress(1, "تصاویر با موفقیت بارگذاری شدند؛ درخواست در حال ثبت است…");
      const selectedModel = modelSelect?.value || "muse-image-edit";
      const paid = true;
      const requestId = createEditRequestId();
      const pending = {
        request_id: requestId, job_id: "", prompt, model: selectedModel, paid,
        conversation_id: conversationId, attachment_ids: attachments.map((item) => item.id),
      };
      savePendingEdit(session.user.id, pending);
      const result = await callArmexApi(session, "", {
        action: "zharf_image_edit",
        request_id: requestId, prompt, model: selectedModel,
        expected_price_toman: liveEditQuote,
        conversation_id: conversationId, attachment_ids: pending.attachment_ids,
      });
      if (result.job?.id) {
        pending.job_id = result.job.id;
        savePendingEdit(session.user.id, pending);
      }
      if (!result.success || !result.job?.id) throw new Error(result.error || "ثبت درخواست ویرایش ناموفق بود.");
      refreshButton();
      setProgress(2, "درخواست ثبت شد؛ مدل تجاری ژرف در حال ویرایش تصویر است…");
      await pollJob(session, result.job.id, currentInputUrls.slice());
    } catch (error) {
      hideProgress();
      const raw = String(error?.message || "");
      if (/شناسه درخواست ویرایش معتبر نیست|شناسه درخواست معتبر نیست/i.test(raw)) {
        // UUID validation happens before the backend can reserve or submit a paid edit.
        clearPendingEdit(session.user.id);
      }
      const friendly = raw.includes("IMAGE_EDIT_PROVIDER_HTTP_429")
        ? "مدل ویرایش تجاری ژرف فعلاً در دسترس نیست؛ بعداً دوباره تلاش کن."
        : raw.includes("IMAGE_EDIT_PROVIDER_HTTP_5")
        ? "سرویس ویرایش تصویر ژرف موقتاً پاسخ نمی‌دهد؛ بعداً دوباره تلاش کن."
        : raw || "ویرایش تصویر ناموفق بود.";
      say(friendly, true); await updateQuota();
    }
    finally { activeJob = false; fileInput.disabled = false; promptInput.disabled = false; refreshButton(); }
  });
  $("ie-download").addEventListener("click", async () => {
    if (!currentOutputUrl) { say("ابتدا باید خروجی ویرایش آماده شود.", true); return; }
    const urls = currentOutputUrls.length ? currentOutputUrls : [currentOutputUrl];
    const localUrls = [];
    try {
      for (let index = 0; index < urls.length; index++) {
        const response = await fetch(urls[index]);
        if (!response.ok) throw new Error("دریافت خروجی شماره " + (index + 1) + " برای دانلود ناموفق بود.");
        const blob = await response.blob();
        const localUrl = URL.createObjectURL(blob); localUrls.push(localUrl);
        const extension = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
        const a = document.createElement("a");
        a.href = localUrl; a.download = "lokal-ai-edited-image-" + (index + 1) + "." + extension;
        a.style.display = "none"; document.body.append(a); a.click(); a.remove();
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      say(urls.length > 1 ? "دانلود هر سه خروجی مستقل آغاز شد." : "دانلود تصویر نهایی آغاز شد.");
    } catch (error) {
      say(error.message || "دانلود تصویر ناموفق بود.", true);
    } finally {
      localUrls.forEach((url) => window.setTimeout(() => URL.revokeObjectURL(url), 60000));
    }
  });
  $("ie-next-stage").addEventListener("click", async () => {
    if (!currentOutputUrl) return;
    try {
      const urls = currentOutputUrls.length ? currentOutputUrls : [currentOutputUrl];
      const blobs = await Promise.all(urls.map(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error("دریافت خروجی برای مرحله بعد ناموفق بود.");
        return response.blob();
      }));
      selectedFiles = blobs.map((blob, index) => new File([blob], "lokal-ai-edit-stage-" + (index + 1) + ".jpg", { type: blob.type || "image/jpeg" }));
      makePreview(selectedFiles); actions.hidden = true; promptInput.value = "";
      say(urls.length > 1 ? urls.length + " خروجی مستقل برای ویرایش مرحله بعد انتخاب شد." : "خروجی مرحله قبل برای ویرایش بعدی انتخاب شد.");
      await updateQuota(); refreshButton();
    } catch { say("بارگذاری خروجی برای مرحله بعد انجام نشد.", true); }
  });
  $("ie-refresh-history").addEventListener("click", loadHistory);
  window.addEventListener("lokal:open-image-editor", () => { void updateQuota(); void loadHistory(); void resumePendingEdit(); });
  window.addEventListener("lokal:clear-private-data", () => {
    selectedFiles = []; currentOutputUrl = ""; currentOutputUrls = []; editorConversationId = null; fileInput.value = "";
    currentInputUrls.forEach((url) => URL.revokeObjectURL(url)); currentInputUrls = [];
    sourcePreview.innerHTML = ""; sourcePreview.hidden = true; promptInput.value = "";
    comparison.innerHTML = '<div class="ie-empty"><span>✧</span><b>برای شروع یک تصویر انتخاب کن</b></div>';
    $("ie-history").innerHTML = ""; actions.hidden = true; quotaLabel.textContent = "برای استفاده از ویرایشگر وارد حساب شو"; hasSession = false; updateSelectedModel(); refreshButton();
  });
  setInterval(() => {
    if (!activeJob && $("page-image-editor")?.classList.contains("active")) void updateQuota();
  }, 5 * 60 * 1000);
  updateSelectedModel();
  void updateQuota(); void loadHistory(); void resumePendingEdit();
}
