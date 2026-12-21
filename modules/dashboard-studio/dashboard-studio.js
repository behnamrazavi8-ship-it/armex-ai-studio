export function initDashboardStudio() {
  const home = document.querySelector("#page-home");
  if (!home || home.dataset.studioReady === "true") return;
  home.dataset.studioReady = "true";

  // Dashboard dropdown video galleries are intentionally disabled.
  // Keep the existing public hero background video unchanged.
  const hero = document.querySelector(".hero-robot-video");
  const heroId = "37c29f56-463e-4ec9-a6b4-731693b0a698";
  if (!hero || hero.dataset.videoJobId === heroId) return;

  hero.muted = true;
  hero.autoplay = true;
  hero.loop = true;
  hero.playsInline = true;
  hero.preload = "auto";
  const reveal = () => {
    hero.classList.add("is-ready");
    hero.dataset.videoJobId = heroId;
  };
  if (hero.readyState >= 2) reveal();
  else ["loadedmetadata", "loadeddata", "canplay", "playing"].forEach(name => hero.addEventListener(name, reveal, { once: true }));
  hero.addEventListener("error", () => {
    hero.classList.remove("is-ready");
    delete hero.dataset.videoJobId;
    console.warn("LOKAL fixed Hero video could not be decoded", { code: hero.error?.code || null });
  }, { once: true });
  if (!hero.getAttribute("src")) {
    hero.src = "/assets/lokal-curated-videos/" + heroId + ".mp4";
    hero.load();
  }
  const play = hero.play();
  if (play && typeof play.catch === "function") play.catch(() => {});
}
