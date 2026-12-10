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
 const tileById=new Map();
 // Keep first-frame downloads bounded on mobile: only two previews may fetch at once,
 // and only the most visible ready preview is allowed to play automatically.
 const visibleTiles=new Map();
 const pendingTiles=[];
 let activeVideoLoads=0;
 const maxConcurrentVideoLoads=2;
 const syncPreviewPlayback=()=>{
  const candidate=[...visibleTiles.entries()]
   .filter(([tile,ratio])=>tile.isConnected&&ratio>0&&tile.querySelector("video")?.readyState>=2)
   .sort((a,b)=>b[1]-a[1])[0]?.[0]||null;
  tileById.forEach(tile=>{
   const video=tile.querySelector("video");
   if(!video)return;
   if(tile===candidate){
    const play=video.play();
    if(play&&typeof play.catch==="function")play.catch(()=>{});
   }else video.pause();
  });
 };
 const pumpVideoLoads=()=>{
  while(activeVideoLoads<maxConcurrentVideoLoads&&pendingTiles.length){
   const tile=pendingTiles.shift();
   if(!tile?.isConnected||!visibleTiles.has(tile))continue;
   const video=tile.querySelector("video");
   if(!video||video.src||video.dataset.loading==="true")continue;
   activeVideoLoads++;
   video.dataset.loading="true";
   let settled=false;
   const finish=()=>{
    if(settled)return;
    settled=true;
    activeVideoLoads=Math.max(0,activeVideoLoads-1);
    delete video.dataset.loading;
    syncPreviewPlayback();
    pumpVideoLoads();
   };
   video.addEventListener("loadeddata",finish,{once:true});
   video.addEventListener("error",finish,{once:true});
   video.preload="auto";
   video.src=tile.dataset.videoUrl||"";
   video.load();
  }
 };
 const observer=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
  entries.forEach(entry=>{
   const tile=entry.target;
   const video=tile.querySelector("video");
   if(!video)return;
   if(entry.isIntersecting){
    visibleTiles.set(tile,entry.intersectionRatio||0);
    if(!video.src&&video.dataset.loading!=="true"&&!pendingTiles.includes(tile))pendingTiles.push(tile);
   }else{
    visibleTiles.delete(tile);
    video.pause();
   }
  });
  syncPreviewPlayback();
  pumpVideoLoads();
 },{root:null,rootMargin:"80px",threshold:[0,0.1,0.35,0.7]}):null;
 const placeTile=(tile,isLandscape)=>{
  const current=tile.dataset.galleryOrientation;
  const next=isLandscape?"landscape":"portrait";
  if(current===next)return;
  tile.classList.remove("lokal-video-tile--landscape","lokal-video-tile--portrait");
  tile.classList.add(isLandscape?"lokal-video-tile--landscape":"lokal-video-tile--portrait");
  tile.dataset.galleryOrientation=next;
  const grids=isLandscape?landscapeGrids:portraitGrids;
  const index=Number(tile.dataset.galleryIndex||0);
  const target=grids[index%grids.length];
  if(tile.parentElement!==target)target.append(tile);
 };
 const renderVideos=videos=>{
  const activeIds=new Set();
  const allGrids=[...landscapeGrids,...portraitGrids];
  videos.forEach((item,index)=>{
   const id=String(item.id||"");
   const url=safeVideoUrl(item.video_url||item.output_url||item.url);
   if(!id||!url)return;
   activeIds.add(id);
   let tile=tileById.get(id);
   if(!tile){
    tile=document.createElement("button");
    tile.type="button";
    tile.className="lokal-video-tile";
    tile.setAttribute("aria-label","Play video");
    tile.dataset.videoId=id;
    tile.dataset.galleryIndex=String(index);
    tile.dataset.videoUrl=url;
    const video=document.createElement("video");
    video.muted=true;
    video.loop=true;
    video.playsInline=true;
    video.preload="none";
    video.setAttribute("muted","");
    video.setAttribute("playsinline","");
    video.setAttribute("aria-hidden","true");
    video.addEventListener("loadedmetadata",()=>{
     if(video.videoWidth>0&&video.videoHeight>0)placeTile(tile,video.videoWidth/video.videoHeight>1.12);
    },{once:true});
    video.addEventListener("loadeddata",()=>tile.classList.add("is-ready"),{once:true});
    video.addEventListener("error",()=>{
     tile.classList.remove("is-ready");
     tile.dataset.mediaError="true";
    });
    tile.append(video);
    tile.addEventListener("click",()=>openViewer(tile.dataset.videoUrl||url));
    tileById.set(id,tile);
    const provisionalGrid=allGrids[index%allGrids.length];
    provisionalGrid.append(tile);
    provisionalGrid.closest(".lokal-tool-preview").hidden=false;
    if(observer)observer.observe(tile);
    else{
     visibleTiles.set(tile,1);
     if(!pendingTiles.includes(tile))pendingTiles.push(tile);
     pumpVideoLoads();
    }
   }else{
    const video=tile.querySelector("video");
    const signedAt=Number(tile.dataset.signedAt||0);
    // Keep an already playing source stable; renew only before its one-hour URL expires.
    if(Date.now()-signedAt>45*60*1000||tile.dataset.mediaError==="true"){
     tile.dataset.videoUrl=url;
     tile.dataset.signedAt=String(Date.now());
     if(video){
      video.pause();
      tile.classList.remove("is-ready");
      video.preload="auto";
      video.src=url;
      video.load();
      syncPreviewPlayback();
      delete tile.dataset.mediaError;
     }
    }
   }
   if(!tile.dataset.signedAt)tile.dataset.signedAt=String(Date.now());
  });
  for(const [id,tile] of tileById){
   if(!activeIds.has(id)){
    observer?.unobserve(tile);
    tile.remove();
    tileById.delete(id);
   }
  }
  allGrids.forEach(grid=>{
   const preview=grid.closest(".lokal-tool-preview");
   if(preview)preview.hidden=grid.children.length===0;
  });
 };
 let loadPromise=null;
 let lastHistoryLoadAt=0;
 const loadPublicHeroVideo=async()=>{
  const hero=document.querySelector(".hero-robot-video");
  const heroId="37c29f56-463e-4ec9-a6b4-731693b0a698";
  if(!hero||hero.dataset.videoJobId===heroId&&hero.classList.contains("is-ready"))return;
  if(hero.dataset.videoRequestPending==="true")return;
  if(Date.now()-Number(hero.dataset.videoLastAttemptAt||0)<10000)return;
  hero.dataset.videoRequestPending="true";
  hero.dataset.videoLastAttemptAt=String(Date.now());
  try{
   if(typeof publicApiKey!=="string"||!publicApiKey.startsWith("sb_publishable_"))throw new Error("Public API key is unavailable");
   const response=await fetch("/api/armex-api?action=public_lokal_hero_video",{headers:{apikey:publicApiKey},cache:"no-store"});
   const result=await response.json().catch(()=>({}));
   const heroUrl=safeVideoUrl(result?.video_url);
   if(!response.ok||result?.success!==true||!heroUrl)throw new Error("Public Hero video URL was not returned");
   hero.muted=true;
   hero.autoplay=true;
   hero.loop=true;
   hero.playsInline=true;
   hero.preload="auto";
   const reveal=()=>{
    hero.classList.add("is-ready");
    hero.dataset.videoJobId=heroId;
   };
   ["loadedmetadata","loadeddata","canplay","playing"].forEach(eventName=>hero.addEventListener(eventName,reveal,{once:true}));
   hero.addEventListener("error",()=>{
    hero.classList.remove("is-ready");
    delete hero.dataset.videoJobId;
    console.warn("LOKAL Hero video media error",{code:hero.error?.code||null});
   },{once:true});
   hero.src=heroUrl;
   hero.load();
   const play=hero.play();
   if(play&&typeof play.catch==="function")play.catch(error=>console.warn("LOKAL Hero autoplay was blocked",error?.name||"play_error"));
  }catch(error){
   console.warn("LOKAL public hero video could not be loaded",error);
  }finally{
   hero.dataset.videoRequestPending="false";
  }
 };
 const loadVideos=async(force=false)=>{
  void loadPublicHeroVideo();
  if(loadPromise)return loadPromise;
  if(!force&&Date.now()-lastHistoryLoadAt<30000)return;
  loadPromise=(async()=>{
   try{
    const {data:{session}}=await supabase.auth.getSession();
    if(!session)return;
    const result=await callArmexApi(session,"?action=alpha_video_history");
    if(result?.success!==true)throw new Error(result?.error||"Video history request was not successful");
    const jobs=Array.isArray(result.jobs)?result.jobs:[];
    const completed=jobs.filter(item=>["completed","complete","success","succeeded","done"].includes(String(item.status||"").toLowerCase()));
    renderVideos(completed);
    lastHistoryLoadAt=Date.now();
   }catch(error){
    console.warn("LOKAL dashboard video history could not be loaded",error);
   }
  })();
  try{return await loadPromise}finally{loadPromise=null}
 };
 // The dashboard module initializes before the page's main auth listener. If the
 // first history request runs before sign-in/session restoration, retry as soon
 // as Supabase announces the authenticated session instead of leaving the wall
 // permanently empty until another video-generation event occurs.
 supabase.auth.onAuthStateChange((event,session)=>{
  if(session&&["INITIAL_SESSION","SIGNED_IN","TOKEN_REFRESHED"].includes(event)){
   void loadVideos(true);
  }else if(event==="SIGNED_OUT"){
   // Keep the last successfully loaded previews visible on the dashboard.
   // No in-flight gallery refresh is started on sign-out.
  }
 });
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible")void loadVideos();
 });
 window.addEventListener("lokal:video-generation-completed",()=>{void loadVideos(true)});
 void loadVideos();
}
