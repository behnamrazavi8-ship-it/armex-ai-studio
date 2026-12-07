const $ = (selector) => document.querySelector(selector);
const transcript = $("#lokal-support-transcript");
const input = $("#lokal-support-input");
const sendButton = $("#lokal-support-send");
const statusLine = $("#lokal-support-status");
const adminModeButton = $("#lokal-support-admin-mode");
const userModeButton = $("#lokal-support-user-mode");
const modelLabel = $("#lokal-support-model");
const history = [];
let mode = "user";
let busy = false;
let adminAllowed = false;

const addMessage = (role, content) => {
  const item = document.createElement("article");
  item.className = "lokal-support-message " + role;
  const label = document.createElement("small");
  label.textContent = role === "user" ? "شما" : mode === "admin" ? "دستیار فنی" : "دستیار LOKAL AI";
  const body = document.createElement("p");
  body.textContent = content;
  item.append(label, body);
  transcript?.append(item);
  if (transcript) transcript.scrollTop = transcript.scrollHeight;
};

const setStatus = (message, error = false) => {
  if (!statusLine) return;
  statusLine.textContent = message;
  statusLine.dataset.error = error ? "true" : "false";
};

const updateMode = (nextMode) => {
  mode = nextMode;
  history.length = 0;
  if (transcript) transcript.replaceChildren();
  userModeButton?.classList.toggle("active", mode === "user");
  adminModeButton?.classList.toggle("active", mode === "admin");
  addMessage("assistant", mode === "admin"
    ? "حالت فنی خصوصی فعال است. خطاها یا اطلاعات غیرمحرمانه را بفرست تا برای عیب‌یابی و آماده‌سازی تغییر امن کمکت کنم. من در این حالت دسترسی مستقیم به سرور، دیتابیس یا مخزن کد ندارم."
    : "سلام! من دستیار LOKAL AI هستم. درباره امکانات، چت، تصویر، ویدیو، کیف پول یا خطاهای برنامه سؤال کن. برای بررسی پرداخت‌های در انتظار، تصمیم نهایی با پشتیبانی انسانی است.");
  setStatus(mode === "admin" ? "حالت مدیریتی محدود به حساب‌های مجاز است." : "پاسخ‌گویی فارسی · بدون هزینه اعتباری برای کاربر");
};

const loadStatus = async () => {
  try {
    const result = await window.lokalSupportRequest({ mode: "status" });
    adminAllowed = result.admin_mode_allowed === true;
    if (adminModeButton) adminModeButton.hidden = !adminAllowed;
    if (modelLabel) modelLabel.textContent = "مدل فعال: " + (result.model || "openai/gpt-4o-mini") + " · از طریق OpenRouter";
    if (!adminAllowed && mode === "admin") updateMode("user");
    if (!transcript?.children.length) updateMode("user");
  } catch (error) {
    setStatus(error?.message || "برای استفاده از دستیار وارد حساب شو.", true);
  }
};

const send = async () => {
  const message = input?.value.trim() || "";
  if (!message || busy) return;
  if (message.length > 4000) {
    setStatus("پیام حداکثر ۴۰۰۰ نویسه باشد.", true);
    return;
  }
  busy = true;
  if (sendButton) sendButton.disabled = true;
  if (input) input.disabled = true;
  addMessage("user", message);
  if (input) input.value = "";
  setStatus("در حال دریافت پاسخ…");
  try {
    const result = await window.lokalSupportRequest({
      action: "support_assistant",
      mode,
      message,
      history: history.slice(-8),
    });
    if (result.mode === "admin" && !adminAllowed) throw new Error("دسترسی مدیریتی تأیید نشد.");
    const answer = String(result.answer || "").trim();
    if (!answer) throw new Error("پاسخ خالی دریافت شد.");
    history.push({ role: "user", content: message }, { role: "assistant", content: answer });
    addMessage("assistant", answer);
    if (modelLabel && result.model) modelLabel.textContent = "مدل فعال: " + result.model + " · از طریق OpenRouter";
    setStatus("پاسخ دریافت شد.");
  } catch (error) {
    addMessage("assistant", error?.message || "ارتباط با دستیار برقرار نشد. دوباره تلاش کن.");
    setStatus("ارسال انجام نشد.", true);
  } finally {
    busy = false;
    if (sendButton) sendButton.disabled = false;
    if (input) {
      input.disabled = false;
      input.focus();
    }
  }
};

sendButton?.addEventListener("click", send);
input?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    send();
  }
});
userModeButton?.addEventListener("click", () => updateMode("user"));
adminModeButton?.addEventListener("click", () => {
  if (adminAllowed) updateMode("admin");
});
$("#lokal-support-clear")?.addEventListener("click", () => updateMode(mode));
window.addEventListener("lokal:open-support", loadStatus);
window.addEventListener("lokal:show-workspace", (event) => {
  if (event.detail?.page === "support") loadStatus();
});
