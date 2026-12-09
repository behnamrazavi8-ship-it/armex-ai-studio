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
 const firstPreview=toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="wan22"]');
 if(firstPreview){
  firstPreview.removeAttribute("aria-hidden");
  firstPreview.append(hub);
 }else{
  toolsPanel.insertAdjacentElement("afterend",hub);
 }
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
   tile.className="lokal-video-tile";
   tile.setAttribute("aria-label","Play horizontal video "+(index+1));
   tile.hidden=true;
   const video=document.createElement("video");
   video.muted=true;
   video.loop=true;
   video.autoplay=true;
   video.playsInline=true;
   video.preload="metadata";
   video.setAttribute("aria-hidden","true");
   video.addEventListener("loadedmetadata",()=>{
    const isLandscape=video.videoWidth>0&&video.videoHeight>0&&video.videoWidth/video.videoHeight>1.12;
    if(!isLandscape){tile.remove();return;}
    tile.hidden=false;
    const play=video.play();
    if(play&&typeof play.catch==="function")play.catch(()=>{});
   },{once:true});
   video.addEventListener("error",()=>tile.remove(),{once:true});
   tile.append(video);
   tile.addEventListener("click",()=>openViewer(url));
   grid.append(tile);
   video.src=url;
   if(video.readyState>=1)video.dispatchEvent(new Event("loadedmetadata"));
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
