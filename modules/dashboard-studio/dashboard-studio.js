export function initDashboardStudio({supabase,callArmexApi}) {
 const home=document.querySelector("#page-home");
 if(!home||home.dataset.studioReady==="true")return;
 const toolsPanel=home.querySelector(".panel");
 if(!toolsPanel)return;
 home.dataset.studioReady="true";

 const hub=document.createElement("section");
 hub.className="lokal-video-wall";
 hub.setAttribute("aria-label","AI video gallery");
 hub.innerHTML='<div class="lokal-video-grid" aria-live="polite"></div>';
 toolsPanel.insertAdjacentElement("afterend",hub);
 const grid=hub.querySelector(".lokal-video-grid");

 const safeVideoUrl=value=>{
  if(typeof value!=="string"||!value.trim())return "";
  try{const url=new URL(value,location.origin);return url.protocol==="https:"||url.origin===location.origin?url.href:""}catch{return ""}
 };
 const openViewer=url=>{
  const overlay=document.createElement("div");
  overlay.className="lokal-video-viewer";
  overlay.innerHTML='<video controls autoplay playsinline></video>';
  const player=overlay.querySelector("video");
  player.src=url;
  document.body.append(overlay);
  document.body.style.overflow="hidden";
  const close=()=>{
   player.pause();
   player.removeAttribute("src");
   player.load();
   overlay.remove();
   document.body.style.overflow="";
   document.removeEventListener("keydown",onKey);
  };
  const onKey=event=>{if(event.key==="Escape")close()};
  overlay.addEventListener("click",event=>{if(event.target===overlay)close()});
  document.addEventListener("keydown",onKey);
  const play=player.play();
  if(play&&typeof play.catch==="function")play.catch(()=>{});
 };
 const renderVideos=videos=>{
  grid.replaceChildren();
  videos.forEach((item,index)=>{
   const url=safeVideoUrl(item.video_url||item.output_url||item.url);
   if(!url)return;
   const tile=document.createElement("button");
   tile.type="button";
   tile.className="lokal-video-tile is-square";
   tile.setAttribute("aria-label","Play video "+(index+1));
   const video=document.createElement("video");
   video.addEventListener("loadedmetadata",()=>{
    const width=video.videoWidth,height=video.videoHeight;
    if(!width||!height)return;
    const ratio=width/height;
    const shape=ratio>1.12?"is-wide":ratio<0.88?"is-tall":"is-square";
    tile.classList.remove("is-wide","is-square","is-tall");
    tile.classList.add(shape);
   },{once:true});
   video.src=url;
   video.muted=true;
   video.loop=true;
   video.autoplay=true;
   video.playsInline=true;
   video.preload="metadata";
   video.setAttribute("aria-hidden","true");
   tile.append(video);
   tile.addEventListener("click",()=>openViewer(url));
   grid.append(tile);
   const play=video.play();
   if(play&&typeof play.catch==="function")play.catch(()=>{});
  });
 };
 const loadVideos=async()=>{
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(!session)return;
   const result=await callArmexApi(session,"?action=alpha_video_history");
   const jobs=Array.isArray(result?.jobs)?result.jobs:[];
   const completed=jobs.filter(item=>["completed","complete","success","succeeded","done"].includes(String(item.status||"").toLowerCase()));
   renderVideos(completed);
  }catch(error){
   // Keep the visual-only wall empty if the private video feed is unavailable.
  }
 };
 window.addEventListener("lokal:video-generation-completed",()=>{void loadVideos()});
 void loadVideos();
}
