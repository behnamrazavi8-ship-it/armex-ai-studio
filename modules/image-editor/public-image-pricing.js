const PRICE_SELECTOR = "[data-image-edit-price]";
const formatToman = (value) => new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(value) + " تومان";

export async function initPublicImagePricing() {
  const nodes = [...document.querySelectorAll(PRICE_SELECTOR)];
  if (!nodes.length) return;
  for (const node of nodes) node.textContent = "در حال دریافت قیمت زنده…";
  try {
    const response = await fetch("/api/image-pricing", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok || result?.success !== true || !Array.isArray(result.prices)) {
      throw new Error("LIVE_IMAGE_PRICING_UNAVAILABLE");
    }
    const prices = new Map(result.prices.map((item) => [String(item.model || ""), item]));
    for (const node of nodes) {
      const item = prices.get(String(node.dataset.imageEditPrice || ""));
      const price = Number(item?.price_toman);
      node.textContent = item?.available === true && Number.isSafeInteger(price) && price > 0
        ? formatToman(price)
        : "فعلاً در دسترس نیست";
    }
  } catch {
    for (const node of nodes) node.textContent = "قیمت زنده در دسترس نیست";
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void initPublicImagePricing(), { once: true });
} else {
  void initPublicImagePricing();
}
