
export function initDashboardStudio({supabase,callArmexApi}) {
 const home=document.querySelector("#page-home");
 if(!home||home.dataset.studioReady==="true")return;
 const toolsPanel=home.querySelector(".panel");
 if(!toolsPanel)return;
 home.dataset.studioReady="true";

 const showcaseVideos=[
  {id:"sora-mitten-astronaut",prompt:"فضانوردی با دستکش‌های بافتنی در فضایی سوررئال",video_url:"https://cdn.openai.com/sora/videos/mitten-astronaut.mp4"},
  {id:"sora-train-window",prompt:"منظره سینمایی از پنجره قطار در حرکت",video_url:"https://cdn.openai.com/sora/videos/train-window.mp4"},
  {id:"sora-birds-river",prompt:"پرواز پرندگان بر فراز رودخانه",video_url:"https://cdn.openai.com/sora/videos/birds-over-river.mp4"},
  {id:"sora-art-museum",prompt:"حرکت دوربین در یک موزه هنری",video_url:"https://cdn.openai.com/sora/videos/art-museum.mp4"},
  {id:"sora-man-cloud",prompt:"مردی در میان ابرها؛ صحنه‌ای خیال‌انگیز",video_url:"https://cdn.openai.com/sora/videos/man-on-the-cloud.mp4"},
  {id:"sora-italian-pup",prompt:"سگ کوچکی در خیابان‌های ایتالیا",video_url:"https://cdn.openai.com/sora/videos/italian-pup.mp4"}
 ];
 const hub=document.createElement("section");
 hub.className="lokal-video-wall panel";
 hub.setAttribute("aria-labelledby","lokalVideoWallTitle");
 hub.innerHTML='<div class="lokal-video-wall-head"><div><span class="eyebrow">LOKAL AI · VIDEO GALLERY</span><h2 id="lokalVideoWallTitle">دنیای ویدئوهای هوش مصنوعی</h2><p>نمونه‌های ویدئویی هوش مصنوعی در قاب‌های مستطیلی و مربعی</p></div><button class="lokal-video-refresh" type="button">به‌روزرسانی</button></div><div class="lokal-video-grid" aria-live="polite"></div><p class="lokal-video-credit">نمونه‌های نمایشی ساخته‌شده با Sora · منبع: OpenAI</p>';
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
 const renderVideos=videos=>{
  grid.replaceChildren();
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
  if(!grid.children.length){
   const state=document.createElement("div");
   state.className="lokal-video-state";
   state.textContent="فعلاً امکان بارگذاری ویدئوها وجود ندارد. اتصال اینترنت را بررسی کن و دوباره تلاش کن.";
   grid.append(state);
  }
 };
 const loadVideos=async()=>{
  refresh.disabled=true;
  refresh.textContent="در حال بارگذاری…";
  renderVideos(showcaseVideos);
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(session){
    const result=await callArmexApi(session,"?action=alpha_video_history");
    const jobs=Array.isArray(result?.jobs)?result.jobs:[];
    const completed=jobs.filter(item=>["completed","complete","success","succeeded","done"].includes(String(item.status||"").toLowerCase()));
    const own=completed.map(item=>({...item,prompt:item.prompt||"ویدئوی ساخته‌شده در LOKAL AI"}));
    const seen=new Set(showcaseVideos.map(item=>item.id));
    const unique=own.filter(item=>!seen.has(item.id));
    renderVideos([...showcaseVideos,...unique]);
   }
  }catch(error){
   // The public showcase remains visible if private history is unavailable.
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
