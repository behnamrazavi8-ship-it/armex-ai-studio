
export function initDashboardStudio({supabase,callArmexApi}) {
 const home=document.querySelector("#page-home");
 if(!home||home.dataset.studioReady==="true")return;
 const toolsPanel=home.querySelector(".panel");
 if(!toolsPanel)return;
 home.dataset.studioReady="true";

 const hub=document.createElement("section");
 hub.className="lokal-video-wall panel";
 hub.setAttribute("aria-labelledby","lokalVideoWallTitle");
 hub.innerHTML='<div class="lokal-video-wall-head"><div><span class="eyebrow">LOKAL AI · VIDEO GALLERY</span><h2 id="lokalVideoWallTitle">دنیای ویدئوهای هوش مصنوعی</h2><p>ویدئوهای ساخته‌شده با هوش مصنوعی، در قاب‌های مستطیلی و مربعی</p></div><button class="lokal-video-refresh" type="button">به‌روزرسانی</button></div><div class="lokal-video-grid" aria-live="polite"><div class="lokal-video-state">در حال دریافت ویدئوهای ساخته‌شده…</div></div>';
 toolsPanel.insertAdjacentElement("afterend",hub);

 const grid=hub.querySelector(".lokal-video-grid");
 const refresh=hub.querySelector(".lokal-video-refresh");
 const overlay=document.createElement("div");
 overlay.className="lokal-video-viewer";
 overlay.hidden=true;
 overlay.innerHTML='<section class="lokal-video-viewer-panel" role="dialog" aria-modal="true" aria-label="پخش ویدئو"><button class="lokal-video-viewer-close" type="button" aria-label="بستن ویدئو">×</button><video controls playsinline></video><p class="lokal-video-viewer-caption"></p></section>';
 document.body.append(overlay);
 const player=overlay.querySelector("video");
 const caption=overlay.querySelector(".lokal-video-viewer-caption");
 const closeButton=overlay.querySelector(".lokal-video-viewer-close");
 let previousFocus=null;

 const closeViewer=()=>{
  overlay.hidden=true;
  player.pause();
  player.removeAttribute("src");
  player.load();
  document.body.style.overflow="";
  previousFocus?.focus?.();
 };
 const openViewer=(url,prompt,trigger)=>{
  previousFocus=trigger;
  player.src=url;
  caption.textContent=prompt||"ویدئوی ساخته‌شده با هوش مصنوعی";
  overlay.hidden=false;
  document.body.style.overflow="hidden";
  closeButton.focus();
  const play=player.play();
  if(play&&typeof play.catch==="function")play.catch(()=>{});
 };
 const safeVideoUrl=value=>{
  if(typeof value!=="string"||!value.trim())return "";
  try{const url=new URL(value,location.origin);return url.protocol==="https:"||url.origin===location.origin?url.href:""}catch{return ""}
 };
 const renderEmpty=message=>{
  grid.replaceChildren();
  const state=document.createElement("div");
  state.className="lokal-video-state";
  state.textContent=message;
  grid.append(state);
 };
 const renderVideos=videos=>{
  grid.replaceChildren();
  if(!videos.length){renderEmpty("هنوز ویدئوی آماده‌ای در تاریخچه حساب وجود ندارد. پس از ساخت اولین ویدئو، اینجا به‌صورت خودکار نمایش داده می‌شود.");return}
  videos.forEach((item,index)=>{
   const url=safeVideoUrl(item.video_url||item.output_url||item.url);
   if(!url)return;
   const tile=document.createElement("button");
   tile.type="button";
   tile.className="lokal-video-tile "+(index%4===0||index%4===3?"is-wide":"is-square");
   tile.setAttribute("aria-label","پخش ویدئو "+(index+1));
   const video=document.createElement("video");
   video.src=url;
   video.muted=true;
   video.loop=true;
   video.autoplay=true;
   video.playsInline=true;
   video.preload="metadata";
   video.setAttribute("aria-hidden","true");
   const text=document.createElement("span");
   text.className="lokal-video-tile-caption";
   text.textContent=(item.prompt||"ویدئوی ساخته‌شده با هوش مصنوعی").trim().slice(0,110);
   tile.append(video,text);
   tile.addEventListener("click",()=>openViewer(url,item.prompt,tile));
   grid.append(tile);
   const play=video.play();
   if(play&&typeof play.catch==="function")play.catch(()=>{});
  });
  if(!grid.children.length)renderEmpty("ویدئوی قابل‌نمایشی در تاریخچه پیدا نشد.");
 };
 const loadVideos=async()=>{
  refresh.disabled=true;
  refresh.textContent="در حال بارگذاری…";
  renderEmpty("در حال دریافت ویدئوهای ساخته‌شده…");
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(!session){renderEmpty("برای دیدن ویدئوهای ساخته‌شده، ابتدا وارد حساب LOKAL AI شو.");return}
   const result=await callArmexApi(session,"?action=alpha_video_history");
   const jobs=Array.isArray(result?.jobs)?result.jobs:[];
   const completed=jobs.filter(item=>{
    const status=String(item.status||"").toLowerCase();
    return !status||["completed","complete","success","succeeded","done"].includes(status);
   });
   renderVideos(completed);
  }catch(error){
   renderEmpty("دریافت ویدئوها انجام نشد. اتصال را بررسی کن و دوباره به‌روزرسانی را بزن.");
  }finally{
   refresh.disabled=false;
   refresh.textContent="به‌روزرسانی";
  }
 };
 refresh.addEventListener("click",loadVideos);
 closeButton.addEventListener("click",closeViewer);
 overlay.addEventListener("click",event=>{if(event.target===overlay)closeViewer()});
 document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!overlay.hidden)closeViewer()});
 void loadVideos();
}
