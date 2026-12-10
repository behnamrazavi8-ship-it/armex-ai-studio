export function initDashboardStudio({supabase,callArmexApi}) {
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
 const landscapeGrid=makeWall(toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="wan22"]'),"ویدیوهای افقی");
 const portraitGrid=makeWall(toolsPanel.querySelector('.lokal-tool-preview[data-preview-for="i2v"]'),"ویدیوهای عمودی");
 const heroRobot=home.querySelector(".dashboard-robot-video");
 const publicHeroRobot=document.querySelector("#public-site .hero-robot-video");
 let heroRobotAssigned=false;
 let portraitHeroCandidateCount=0;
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
  landscapeGrid.replaceChildren();
  portraitGrid.replaceChildren();
  landscapeGrid.closest(".lokal-tool-preview").hidden=true;
  portraitGrid.closest(".lokal-tool-preview").hidden=true;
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
    const isLandscape=video.videoWidth>0&&video.videoHeight>0&&video.videoWidth/video.videoHeight>1.12;
    if(video.videoWidth<=0||video.videoHeight<=0)return;
    tile.classList.add(isLandscape?"lokal-video-tile--landscape":"lokal-video-tile--portrait");
    if(!isLandscape)portraitHeroCandidateCount++;
    if(!isLandscape&&portraitHeroCandidateCount===2&&heroRobot&&!heroRobotAssigned){
     heroRobotAssigned=true;
     heroRobot.src=url;
     heroRobot.addEventListener("loadeddata",()=>{
      heroRobot.classList.add("is-ready");
      const heroPlay=heroRobot.play();
      if(heroPlay&&typeof heroPlay.catch==="function")heroPlay.catch(()=>{});
     },{once:true});
     if(publicHeroRobot){
      publicHeroRobot.src=url;
      publicHeroRobot.addEventListener("loadeddata",()=>{
       publicHeroRobot.classList.add("is-ready");
       const publicPlay=publicHeroRobot.play();
       if(publicPlay&&typeof publicPlay.catch==="function")publicPlay.catch(()=>{});
      },{once:true});
     }
    }
    tile.hidden=false;
    const targetGrid=isLandscape?landscapeGrid:portraitGrid;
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
 const loadVideos=async()=>{
  const sequence=++loadSequence;
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(sequence!==loadSequence)return;
   if(!session)return;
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
