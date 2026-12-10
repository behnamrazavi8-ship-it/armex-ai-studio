export function initDashboardStudio({supabase,callArmexApi,publicApiKey}) {
 const home=document.querySelector("#page-home");
 if(!home||home.dataset.studioReady==="true")return;
 const toolsPanel=home.querySelector(".panel");
 if(!toolsPanel)return;
 home.dataset.studioReady="true";

 const makeWall=(preview,label)=>{
  const wall=document.createElement("section");
  wall.className="lokal-video-wall";
  wall.setAttribute("aria-label",label);
  wall.innerHTML='<div class="lokal-video-grid" aria-live="polite"></div>';
  if(preview){preview.hidden=true;preview.removeAttribute("aria-hidden");preview.append(wall);}
  return wall.querySelector(".lokal-video-grid");
 };
 const landscapeGrids=[
  makeWall(toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="wan22"]'),"ویدیوهای افقی ابزار اول"),
  makeWall(toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="v2v"]'),"ویدیوهای افقی ابزار سوم")
 ];
 const portraitGrids=[
  makeWall(toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="i2v"]'),"ویدیوهای عمودی ابزار دوم"),
  makeWall(toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="t2v"]'),"ویدیوهای عمودی ابزار چهارم")
 ];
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
  const allGrids=[...landscapeGrids,...portraitGrids];
  allGrids.forEach(grid=>{
   grid.replaceChildren();
   grid.closest(".lokal-tool-preview").hidden=true;
  });
  let landscapeIndex=0;
  let portraitIndex=0;
  videos.forEach((item,index)=>{
   const url=safeVideoUrl(item.video_url||item.output_url||item.url);
   if(!url)return;
   const tile=document.createElement("button");
   tile.type="button";
   tile.className="lokal-video-tile";
   tile.setAttribute("aria-label","Play video "+(index+1));
   tile.hidden=true;
   const video=document.createElement("video");
   video.muted=true;
   video.loop=true;
   video.autoplay=true;
   video.playsInline=true;
   video.preload="metadata";
   video.setAttribute("aria-hidden","true");
   video.addEventListener("loadedmetadata",()=>{
    if(video.videoWidth<=0||video.videoHeight<=0)return;
    const isLandscape=video.videoWidth/video.videoHeight>1.12;
    tile.classList.add(isLandscape?"lokal-video-tile--landscape":"lokal-video-tile--portrait");
    const targetGrids=isLandscape?landscapeGrids:portraitGrids;
    const targetIndex=isLandscape?landscapeIndex++%landscapeGrids.length:portraitIndex++%portraitGrids.length;
    const targetGrid=targetGrids[targetIndex];
    tile.hidden=false;
    targetGrid.append(tile);
    targetGrid.closest(".lokal-tool-preview").hidden=false;
    const play=video.play();
    if(play&&typeof play.catch==="function")play.catch(()=>{});
   },{once:true});
   video.addEventListener("error",()=>tile.remove(),{once:true});
   tile.append(video);
   tile.addEventListener("click",()=>openViewer(url));
   video.src=url;
   if(video.readyState>=1)video.dispatchEvent(new Event("loadedmetadata"));
  });
 };
 let loadSequence=0;
 const loadPublicHeroVideo=async()=>{
  const hero=document.querySelector(".hero-robot-video");
  if(!hero||hero.dataset.videoJobId==="37c29f56-463e-4ec9-a6b4-731693b0a698")return;
  try{
   if(typeof publicApiKey!=="string"||!publicApiKey.startsWith("sb_publishable_"))throw new Error("Public API key is unavailable");
   const response=await fetch("/api/armex-api?action=public_lokal_hero_video",{headers:{apikey:publicApiKey}});
   const result=await response.json().catch(()=>({}));
   const heroUrl=safeVideoUrl(result?.video_url);
   if(response.ok&&result?.success===true&&heroUrl){
    // The Luxe theme keeps the Hero video transparent until its first frame is decoded.
    // Reveal it only after the browser has actual video data to paint.
    hero.addEventListener("loadeddata",()=>hero.classList.add("is-ready"),{once:true});
    hero.addEventListener("error",()=>hero.classList.remove("is-ready"),{once:true});
    hero.src=heroUrl;
    hero.dataset.videoJobId="37c29f56-463e-4ec9-a6b4-731693b0a698";
    hero.load();
    const play=hero.play();
    if(play&&typeof play.catch==="function")play.catch(()=>{});
   }
  }catch(error){console.warn("LOKAL public hero video could not be loaded",error)}
 };
 const loadVideos=async()=>{
  const sequence=++loadSequence;
  void loadPublicHeroVideo();
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(sequence!==loadSequence)return;
   if(!session)return;
   // History is used only for the four dashboard galleries, never for the public Hero.
   const result=await callArmexApi(session,"?action=alpha_video_history");
   if(sequence!==loadSequence)return;
   if(result?.success!==true)throw new Error(result?.error||"Video history request was not successful");
   const jobs=Array.isArray(result.jobs)?result.jobs:[];
   const completed=jobs.filter(item=>["completed","complete","success","succeeded","done"].includes(String(item.status||"").toLowerCase()));
   renderVideos(completed);
  }catch(error){
   if(sequence===loadSequence)console.warn("LOKAL dashboard video history could not be loaded",error);
  }
 };
 // The dashboard module initializes before the page's main auth listener. If the
 // first history request runs before sign-in/session restoration, retry as soon
 // as Supabase announces the authenticated session instead of leaving the wall
 // permanently empty until another video-generation event occurs.
 supabase.auth.onAuthStateChange((event,session)=>{
  if(session&&["INITIAL_SESSION","SIGNED_IN","TOKEN_REFRESHED"].includes(event)){
   void loadVideos();
  }else if(event==="SIGNED_OUT"){
   // Keep the last successfully loaded previews visible on the dashboard.
   // A sign-out must stop in-flight requests, not erase already rendered history.
   loadSequence++;
  }
 });
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible")void loadVideos();
 });
 window.addEventListener("lokal:video-generation-completed",()=>{void loadVideos()});
 void loadVideos();
}
