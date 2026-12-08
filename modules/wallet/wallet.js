const $ = (selector, root = document) => root.querySelector(selector);
const PENDING_KEY = "lokal_wallet_bank_transfer_pending_v1";
const statusText = {
  pending: "در انتظار بررسی رسید",
  approved: "تأیید و موجودی شارژ شد",
  rejected: "رد شده",
};
const formatNumber = (value) => Number(value || 0).toLocaleString("fa-IR");
const normalizeDigits = (value) => String(value || "")
  .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
  .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "medium", timeStyle: "short",
  }).format(date);
};
const node = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
};

export function initWalletPayments({ supabase, callArmexApi, loadWalletBalance }) {
  const form = $("#wallet-bank-transfer-form");
  const amountInput = $("#wallet-payment-amount");
  const trackingInput = $("#wallet-bank-tracking");
  const receiptInput = $("#wallet-receipt-file");
  const receiptLabel = $("#wallet-receipt-file-label");
  const receiptPicker = $(".wallet-receipt-picker");
  const receiptPreview = $("#wallet-receipt-preview");
  const submitButton = $("#wallet-send-receipt");
  const status = $("#wallet-payment-status");
  const history = $("#wallet-payment-history");
  const adminPanel = $("#wallet-admin-review");
  const adminQueue = $("#wallet-admin-queue");
  const refreshHistoryButton = $("#wallet-refresh-history");
  const refreshAdminButton = $("#wallet-admin-refresh");
  const payexaSandboxCreate = $("#wallet-payexa-sandbox-create");
  const payexaSandboxLink = $("#wallet-payexa-sandbox-link");
  const payexaSandboxVerify = $("#wallet-payexa-sandbox-verify");
  const payexaSandboxStatus = $("#wallet-payexa-sandbox-status");
  const PAYEXA_SANDBOX_PENDING_KEY = "lokal_payexa_sandbox_payment_v1";
  const cryptoForm = $("#wallet-crypto-form");
  const cryptoAsset = $("#wallet-crypto-asset");
  const cryptoAmount = $("#wallet-crypto-amount");
  const cryptoTxid = $("#wallet-crypto-txid");
  const cryptoSubmit = $("#wallet-crypto-submit");
  const cryptoStatus = $("#wallet-crypto-status");
  let selectedFile = null;
  let previewUrl = null;
  let busy = false;
  let paymentEnabled = false;
  let cryptoEnabled = false;
  let cryptoBusy = false;

  const setStatus = (message, isError = false) => {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("error", isError);
  };
  const readPending = () => {
    try {
      const value = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
      return value && typeof value === "object" ? value : null;
    } catch { return null; }
  };
  const savePending = (value) => {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(value)); } catch {}
  };
  const clearPending = () => {
    try { localStorage.removeItem(PENDING_KEY); } catch {}
  };
  const currentSession = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("برای ثبت درخواست شارژ ابتدا وارد حساب کاربری شو.");
    return session;
  };
  const clearPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    if (receiptPreview) {
      receiptPreview.removeAttribute("src");
      receiptPreview.hidden = true;
    }
  };
  const setFile = (file) => {
    selectedFile = file || null;
    clearPreview();
    if (!selectedFile) {
      if (receiptLabel) receiptLabel.textContent = "برای انتخاب تصویر رسید کلیک کن";
      if (submitButton) submitButton.disabled = true;
      return;
    }
    const validMime = ["image/jpeg", "image/png", "image/webp"].includes(selectedFile.type);
    if (!validMime || selectedFile.size <= 0 || selectedFile.size > 5 * 1024 * 1024) {
      selectedFile = null;
      if (receiptInput) receiptInput.value = "";
      if (receiptLabel) receiptLabel.textContent = "فرمت یا حجم تصویر معتبر نیست.";
      if (submitButton) submitButton.disabled = true;
      setStatus("رسید باید تصویر JPG، PNG یا WebP و حداکثر ۵ مگابایت باشد.", true);
      return;
    }
    previewUrl = URL.createObjectURL(selectedFile);
    if (receiptPreview) {
      receiptPreview.src = previewUrl;
      receiptPreview.hidden = false;
    }
    if (receiptLabel) receiptLabel.textContent = selectedFile.name;
    if (submitButton) submitButton.disabled = false;
    setStatus("تصویر رسید آمادهٔ ارسال است.");
  };

  const renderPaymentHistory = (orders) => {
    if (!history) return;
    history.replaceChildren();
    if (!orders?.length) {
      history.append(node("div", "empty", "هنوز درخواست شارژی ثبت نکرده‌ای."));
      return;
    }
    for (const order of orders) {
      const row = node("article", "wallet-payment-row");
      const meta = node("div", "wallet-payment-meta");
      meta.append(
        node("strong", "", order.payment_method === "crypto" ? formatNumber(order.amount) + " " + String(order.currency || "") + " · " + formatNumber(order.credits) + " تومان شارژ" : formatNumber(order.amount_toman) + " تومان شارژ"),
        node("small", "", formatDate(order.created_at)),
      );
      if (order.submitted_txid) meta.append(node("small", "", "شماره پیگیری: " + order.submitted_txid));
      if (order.receipt_submitted_at) meta.append(node("small", "", "رسید ارسال شد: " + formatDate(order.receipt_submitted_at)));
      if (order.receipt_url) {
        const link = node("a", "wallet-receipt-link", "مشاهده تصویر رسید");
        link.href = order.receipt_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        meta.append(link);
      }
      if (order.receipt_analysis?.status === "manual_review") {
        meta.append(node("small", "", "تحلیل خودکار کامل نشد؛ رسید به‌صورت دستی بررسی می‌شود."));
      } else if (order.receipt_analysis?.checks?.amount_match === false) {
        meta.append(node("small", "", "مبلغ خوانده‌شده با مبلغ ثبت‌شده یکسان نیست؛ بررسی دستی لازم است."));
      }
      const pill = node("span", "wallet-status-pill " + (order.status || "pending"),
        statusText[order.status] || "در حال بررسی");
      row.append(meta, pill);
      history.append(row);
    }
  };

  const renderAnalysis = (analysis) => {
    if (!analysis) return "تحلیل هوشمند هنوز در دسترس نیست؛ بررسی دستی لازم است.";
    const extracted = analysis.extracted || {};
    const checks = analysis.checks || {};
    const lines = [
      "وضعیت تحلیل: " + (analysis.status === "analyzed" ? "انجام شد" : "نیازمند بررسی دستی"),
      "مبلغ خوانده‌شده: " + (extracted.amount_toman ? formatNumber(extracted.amount_toman) + " تومان" : "خوانا نبود"),
      "شماره پیگیری خوانده‌شده: " + (extracted.tracking_number || "خوانا نبود"),
      "چهار رقم آخر کارت مبدأ: " + (extracted.sender_card_last4 || "خوانا نبود"),
      "چهار رقم آخر کارت مقصد: " + (extracted.recipient_card_last4 || "خوانا نبود"),
      "نام صاحب کارت: " + (extracted.recipient_name || "خوانا نبود"),
      "بانک مبدأ: " + (extracted.sender_bank || "خوانا نبود"),
      "تطبیق مبلغ: " + (checks.amount_match === true ? "مطابق" : checks.amount_match === false ? "مغایرت" : "نامشخص"),
      "تطبیق پیگیری: " + (checks.tracking_match === true ? "مطابق" : checks.tracking_match === false ? "مغایرت" : "نامشخص"),
      "تطبیق کارت مقصد: " + (checks.recipient_card_match === true ? "مطابق" : checks.recipient_card_match === false ? "مغایرت" : "نامشخص"),
      "اعتماد مدل: " + (analysis.confidence == null ? "نامشخص" : Math.round(analysis.confidence * 100) + "٪"),
    ];
    if (analysis.risk?.suspicious) {
      lines.push("هشدار امنیتی: " + (analysis.risk.severity === "high" ? "زیاد" : "متوسط"));
      lines.push("دلایل هشدار: " + (Array.isArray(analysis.risk.reasons) ? analysis.risk.reasons.join("، ") : "نیازمند بررسی"));
    }
    if (analysis.admin_alert) lines.push("ایمیل مدیر: " + (analysis.admin_alert.status === "sent" ? "ارسال شد" : analysis.admin_alert.status === "not_configured" ? "تنظیم نشده؛ هشدار در صف مدیریت باقی است" : "ارسال ناموفق؛ هشدار در صف مدیریت باقی است"));
    if (analysis.error_code) lines.push("جزئیات: " + analysis.error_code);
    return lines.join("\n");
  };

  const loadHistory = async (session) => {
    if (!session) {
      paymentEnabled = false;
      if (submitButton) submitButton.disabled = !selectedFile || busy;
      renderPaymentHistory([]);
      if (adminPanel) adminPanel.hidden = true;
      return;
    }
    try {
      const config = await callArmexApi(session, "?action=payment_config");
      paymentEnabled = config?.bank_transfer?.enabled === true;
      cryptoEnabled = config?.crypto?.enabled === true;
      if (submitButton) submitButton.disabled = !selectedFile || busy;
      if (cryptoSubmit) cryptoSubmit.disabled = !cryptoEnabled || cryptoBusy;
    } catch {
      paymentEnabled = false;
      if (submitButton) submitButton.disabled = true;
    }
    try {
      const result = await callArmexApi(session, "?action=payment_history");
      renderPaymentHistory(result.orders || []);
    } catch (error) {
      if (history) history.replaceChildren(node("div", "empty", "دریافت تاریخچه پرداخت ناموفق بود. دوباره تلاش کن."));
      console.warn("Payment history unavailable", error);
    }
    try {
      const result = await callArmexApi(session, "?action=payment_admin_queue");
      if (adminPanel) adminPanel.hidden = false;
      renderAdminQueue(session, result.orders || []);
    } catch (error) {
      if (adminPanel) adminPanel.hidden = true;
      if (error?.status !== 403) console.warn("Payment admin queue unavailable", error);
    }
  };


  const setPayexaSandboxStatus = (message, isError = false) => {
    if (!payexaSandboxStatus) return;
    payexaSandboxStatus.textContent = message;
    payexaSandboxStatus.classList.toggle("error", isError);
  };
  const readPayexaSandboxPayment = () => {
    try {
      const value = JSON.parse(localStorage.getItem(PAYEXA_SANDBOX_PENDING_KEY) || "null");
      return value && typeof value.payment_id === "string" ? value : null;
    } catch { return null; }
  };
  const callPayexaSandbox = async (payload) => {
    const session = await currentSession();
    const publicKey = window.LOKAL_CONFIG?.supabaseAnonKey;
    if (!publicKey) throw new Error("کلید عمومی برنامه برای احراز هویت آزمایش در دسترس نیست.");
    const response = await fetch("/api/payexa-sandbox", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + session.access_token,
        "apikey": publicKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true) {
      throw new Error(result.error || "ارتباط با محیط آزمایشی پی‌اکسا ناموفق بود.");
    }
    return result;
  };
  const createPayexaSandboxPayment = async () => {
    if (!payexaSandboxCreate) return;
    payexaSandboxCreate.disabled = true;
    setPayexaSandboxStatus("در حال ایجاد پرداخت آزمایشی در Sandbox…");
    try {
      const result = await callPayexaSandbox({ action: "create" });
      localStorage.setItem(PAYEXA_SANDBOX_PENDING_KEY, JSON.stringify({
        payment_id: result.payment_id,
        order_id: result.order_id,
        created_at: new Date().toISOString(),
      }));
      if (payexaSandboxLink && typeof result.payment_url === "string") {
        payexaSandboxLink.href = result.payment_url;
        payexaSandboxLink.hidden = false;
      }
      if (payexaSandboxVerify) payexaSandboxVerify.disabled = false;
      setPayexaSandboxStatus("پرداخت آزمایشی ساخته شد؛ مبلغ ثابت ۵۰٬۰۰۰ تومان است و هیچ اعتباری در LOKAL AI شارژ نمی‌شود. صفحه پرداخت را باز کن و یکی از حالت‌های آزمایش را انتخاب کن.");
    } catch (error) {
      setPayexaSandboxStatus(String(error?.message || "ایجاد پرداخت آزمایشی ناموفق بود."), true);
    } finally {
      payexaSandboxCreate.disabled = false;
    }
  };
  const verifyPayexaSandboxPayment = async () => {
    if (!payexaSandboxVerify) return;
    const pending = readPayexaSandboxPayment();
    if (!pending) {
      setPayexaSandboxStatus("ابتدا یک پرداخت آزمایشی جدید ایجاد کن.", true);
      payexaSandboxVerify.disabled = true;
      return;
    }
    payexaSandboxVerify.disabled = true;
    setPayexaSandboxStatus("در حال استعلام و تأیید وضعیت از API آزمایشی پی‌اکسا…");
    try {
      const result = await callPayexaSandbox({ action: "verify", payment_id: pending.payment_id });
      if (result.status === "verified") {
        setPayexaSandboxStatus(result.first_verification
          ? "پی‌اکسا پرداخت آزمایشی را تأیید کرد. این فقط نتیجه Sandbox است و هیچ کیف پولی شارژ نشده است."
          : "این پرداخت آزمایشی قبلاً تأیید شده است. هیچ کیف پولی شارژ نشده است.");
      } else if (result.status === "expired") {
        setPayexaSandboxStatus("پرداخت آزمایشی منقضی شده است؛ هیچ کیف پولی شارژ نشده است.");
      } else {
        setPayexaSandboxStatus("هنوز پرداخت آزمایشی ثبت نشده است؛ اگر حالت موفق را انتخاب کرده‌ای، کمی بعد دوباره استعلام کن.");
      }
    } catch (error) {
      setPayexaSandboxStatus(String(error?.message || "استعلام آزمایشی ناموفق بود."), true);
    } finally {
      payexaSandboxVerify.disabled = false;
    }
  };
  const savedPayexaSandboxPayment = readPayexaSandboxPayment();
  if (savedPayexaSandboxPayment && payexaSandboxVerify) payexaSandboxVerify.disabled = false;
  payexaSandboxCreate?.addEventListener("click", () => void createPayexaSandboxPayment());
  payexaSandboxVerify?.addEventListener("click", () => void verifyPayexaSandboxPayment());

  const renderAdminQueue = (session, orders) => {
    if (!adminQueue) return;
    adminQueue.replaceChildren();
    if (!orders.length) {
      adminQueue.append(node("div", "empty", "در حال حاضر رسیدی در صف بررسی نیست."));
      return;
    }
    for (const order of orders) {
      const card = node("article", "wallet-admin-row");
      const head = node("div", "wallet-admin-row-head");
      const title = node("strong", "", order.payment_method === "crypto" ? formatNumber(order.amount) + " " + String(order.currency || "") + " · " + formatNumber(order.credits) + " تومان شارژ" : formatNumber(order.amount_toman) + " تومان شارژ");
      const date = node("small", "", formatDate(order.created_at));
      head.append(title, date);
      card.append(head);
      card.append(node("small", "", "شناسه کاربر: " + order.user_id));
      if (order.submitted_txid) card.append(node("small", "", "شماره پیگیری: " + order.submitted_txid));
      card.append(node("small", "", "ثبت رسید: " + (order.receipt_submitted_at ? formatDate(order.receipt_submitted_at) : "رسید هنوز ارسال نشده")));
      card.append(node("pre", "wallet-admin-analysis", renderAnalysis(order.receipt_analysis)));
      if (order.receipt_url) {
        const link = node("a", "wallet-receipt-link", "باز کردن تصویر رسید");
        link.href = order.receipt_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        card.append(link);
      }
      const actions = node("div", "wallet-admin-actions");
      const approve = node("button", "btn btn-small", "تأیید و شارژ کیف پول");
      const reject = node("button", "btn btn-ghost btn-small", "رد رسید");
      approve.type = "button";
      reject.type = "button";
      approve.addEventListener("click", async () => {
        if (!window.confirm("پرداخت را در حساب بانکی بررسی کرده‌ای و از واریز واقعی این مبلغ مطمئنی؟ پس از تأیید، کیف پول کاربر شارژ می‌شود.")) return;
        approve.disabled = reject.disabled = true;
        try {
          await callArmexApi(session, "", { action: "review_payment", order_id: order.id, decision: "approve" });
          await loadHistory(session);
          await loadWalletBalance(session);
        } catch (error) {
          window.alert(String(error?.message || "تأیید پرداخت ناموفق بود."));
          approve.disabled = reject.disabled = false;
        }
      });
      reject.addEventListener("click", async () => {
        const reason = window.prompt("دلیل رد رسید را وارد کن:");
        if (reason === null) return;
        approve.disabled = reject.disabled = true;
        try {
          await callArmexApi(session, "", { action: "review_payment", order_id: order.id, decision: "reject", reason });
          await loadHistory(session);
        } catch (error) {
          window.alert(String(error?.message || "رد پرداخت ناموفق بود."));
          approve.disabled = reject.disabled = false;
        }
      });
      actions.append(approve, reject);
      card.append(actions);
      adminQueue.append(card);
    }
  };

  const submitReceipt = async (event) => {
    event.preventDefault();
    if (busy) return;
    const amountToman = Number(normalizeDigits(amountInput?.value?.trim()));
    const tracking = normalizeDigits(trackingInput?.value?.trim() || "");
    if (!Number.isSafeInteger(amountToman) || amountToman < 1000 || amountToman > 100000000) {
      setStatus("مبلغ واریزی باید بین ۱٬۰۰۰ تا ۱۰۰٬۰۰۰٬۰۰۰ تومان باشد.", true);
      amountInput?.focus();
      return;
    }
    if (!selectedFile) {
      setStatus("تصویر رسید پرداخت را انتخاب کن؛ ارسال رسید اجباری است.", true);
      receiptInput?.focus();
      return;
    }
    if (tracking.length > 100) {
      setStatus("شماره پیگیری نباید بیشتر از ۱۰۰ نویسه باشد.", true);
      return;
    }
    busy = true;
    if (submitButton) submitButton.disabled = true;
    try {
      const session = await currentSession();
      // The create action is the authoritative server-side configuration check.
      // Avoid a separate payment_config preflight that can block submission on a stale or inconsistent response.
      let pending = readPending();
      if (!pending || pending.amount_toman !== amountToman || pending.bank_tracking_number !== tracking) {
        pending = { request_id: crypto.randomUUID(), amount_toman: amountToman, bank_tracking_number: tracking, order_id: null };
        savePending(pending);
      }
      let orderId = pending.order_id;
      if (!orderId) {
        setStatus("مرحله ۱ از ۳ · ثبت درخواست شارژ…");
        const created = await callArmexApi(session, "", {
          action: "create_bank_payment",
          request_id: pending.request_id,
          amount_toman: amountToman,
          bank_tracking_number: tracking,
        });
        if (!created.success || !created.order?.id) throw new Error(created.error || "ثبت درخواست شارژ ناموفق بود.");
        orderId = created.order.id;
        pending.order_id = orderId;
        savePending(pending);
      }
      setStatus("مرحله ۲ از ۳ · بارگذاری امن تصویر رسید…");
      const upload = await callArmexApi(session, "", {
        action: "create_receipt_upload",
        order_id: orderId,
        mime_type: selectedFile.type,
      });
      if (!upload.success) throw new Error(upload.error || "آماده‌سازی بارگذاری رسید ناموفق بود.");
      if (!upload.already_submitted) {
        if (!upload.token || !upload.path) throw new Error("اطلاعات بارگذاری امن رسید کامل نیست.");
        const { error: uploadError } = await supabase.storage.from("payment-receipts")
          .uploadToSignedUrl(upload.path, upload.token, selectedFile, {
            contentType: selectedFile.type,
            upsert: false,
          });
        if (uploadError) throw new Error("بارگذاری رسید ناموفق بود: " + uploadError.message);
      }
      setStatus("مرحله ۳ از ۳ · تحلیل رسید و ارسال برای بررسی…");
      const submitted = await callArmexApi(session, "", { action: "submit_bank_receipt", order_id: orderId });
      if (!submitted.success) throw new Error(submitted.error || "ثبت نهایی رسید ناموفق بود.");
      clearPending();
      if (form) form.reset();
      setFile(null);
      setStatus(submitted.receipt_analysis?.status === "analyzed"
        ? "رسید با موفقیت ارسال و تحلیل اولیه شد؛ پس از بررسی پرداخت، کیف پول شارژ می‌شود."
        : "رسید ارسال شد؛ تحلیل خودکار در دسترس نبود و رسید به‌صورت دستی بررسی می‌شود.");
      await loadHistory(session);
      await loadWalletBalance(session);
    } catch (error) {
      setStatus(String(error?.message || "ارسال رسید ناموفق بود. اطلاعات درخواست حفظ شده تا بتوانی دوباره تلاش کنی."), true);
    } finally {
      busy = false;
      if (submitButton) submitButton.disabled = !selectedFile;
    }
  };


  const setCryptoStatus = (message, isError = false) => {
    if (!cryptoStatus) return;
    cryptoStatus.textContent = message;
    cryptoStatus.classList.toggle("error", isError);
  };
  const submitCryptoPayment = async (event) => {
    event.preventDefault();
    if (cryptoBusy) return;
    const asset = cryptoAsset?.value === "BNB" ? "BNB" : "USDT";
    const amount = Number(normalizeDigits(cryptoAmount?.value?.trim()));
    const txid = String(cryptoTxid?.value || "").trim();
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      setCryptoStatus("مقدار واریزی معتبر نیست.", true);
      cryptoAmount?.focus();
      return;
    }
    if (!/^0x[a-fA-F0-9]{64}$/.test(txid)) {
      setCryptoStatus("شناسه تراکنش باید یک TXID معتبر شبکه BEP20 باشد.", true);
      cryptoTxid?.focus();
      return;
    }
    cryptoBusy = true;
    if (cryptoSubmit) cryptoSubmit.disabled = true;
    try {
      const session = await currentSession();
      const config = await callArmexApi(session, "?action=payment_config");
      if (config?.crypto?.enabled !== true) {
        throw new Error("پرداخت رمزارزی هنوز در تنظیمات امن سرور فعال نشده است.");
      }
      setCryptoStatus("در حال ثبت تراکنش برای بررسی…");
      const result = await callArmexApi(session, "", {
        action: "submit_crypto_payment",
        asset,
        network: "BEP20",
        amount,
        txid,
      });
      if (!result?.success) throw new Error(result?.error || "ثبت تراکنش ناموفق بود.");
      if (cryptoForm) cryptoForm.reset();
      setCryptoStatus("تراکنش ثبت شد و در انتظار بررسی دستی است. پس از تأیید شبکه و واریز واقعی، اعتبار اضافه می‌شود.");
      await loadHistory(session);
      await loadWalletBalance(session);
    } catch (error) {
      setCryptoStatus(String(error?.message || "ثبت تراکنش ناموفق بود."), true);
    } finally {
      cryptoBusy = false;
      if (cryptoSubmit) cryptoSubmit.disabled = !cryptoEnabled;
    }
  };
  cryptoForm?.addEventListener("submit", (event) => void submitCryptoPayment(event));

  receiptInput?.addEventListener("change", () => setFile(receiptInput.files?.[0] || null));
  receiptPicker?.addEventListener("dragover", (event) => {
    event.preventDefault();
    receiptPicker.classList.add("dragover");
  });
  receiptPicker?.addEventListener("dragleave", () => receiptPicker.classList.remove("dragover"));
  receiptPicker?.addEventListener("drop", (event) => {
    event.preventDefault();
    receiptPicker.classList.remove("dragover");
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    if (receiptInput) receiptInput.files = transfer.files;
    setFile(file);
  });
  form?.addEventListener("submit", (event) => void submitReceipt(event));
  refreshHistoryButton?.addEventListener("click", async () => {
    const session = await currentSession().catch(() => null);
    await loadHistory(session);
  });
  refreshAdminButton?.addEventListener("click", async () => {
    const session = await currentSession().catch(() => null);
    await loadHistory(session);
  });

  window.lokalLoadPayments = (session) => void loadHistory(session);
  void currentSession().then(loadHistory).catch(() => loadHistory(null));
}
