export function initDashboardStudio() {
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
 const maxConcurrentVideoLoads=4;
 const maxConcurrentPreviewPlayback=4;
 const syncPreviewPlayback=()=>{
  const activeTiles=new Set([...visibleTiles.entries()]
   .filter(([tile,ratio])=>tile.isConnected&&ratio>0&&tile.querySelector("video")?.readyState>=2)
   .sort((a,b)=>b[1]-a[1])
   .slice(0,maxConcurrentPreviewPlayback)
   .map(([tile])=>tile));
  tileById.forEach(tile=>{
   const video=tile.querySelector("video");
   if(!video)return;
   if(activeTiles.has(tile)){
    if(video.paused){
     const play=video.play();
     if(play&&typeof play.catch==="function")play.catch(()=>{});
    }
   }else if(!video.paused)video.pause();
  });
 };
 const pumpVideoLoads=()=>{
  while(activeVideoLoads<maxConcurrentVideoLoads&&pendingTiles.length){
   pendingTiles.sort((a,b)=>(visibleTiles.get(b)||0)-(visibleTiles.get(a)||0));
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
   video.src=tile.dataset.previewUrl||tile.dataset.videoUrl||"";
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
 },{root:null,rootMargin:"300px",threshold:[0,0.1,0.35,0.7]}):null;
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
    tile.dataset.previewUrl=safeVideoUrl(item.preview_url)||url;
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
    const previewSection=provisionalGrid.closest(".lokal-tool-preview");
    if(previewSection)previewSection.hidden=false;
    if(observer)observer.observe(tile);
    else{
     visibleTiles.set(tile,1);
     if(!pendingTiles.includes(tile))pendingTiles.push(tile);
     pumpVideoLoads();
    }
   }else{
    // Static CDN URLs do not expire; keep the already-started media request stable.
   }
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
 const curatedVideoIds=["355188f6-e0c2-410a-bc89-2aa6da3698bb","37c29f56-463e-4ec9-a6b4-731693b0a698","8d15447c-39e9-4497-97e1-d3c28e3afc8d","21a81933-74e6-4de3-a29b-0726060a2677","c4b28d7d-ebfc-499e-948f-b2078ccf88ae","4c56480d-aaf1-4250-b6ae-909866d7f4fd","2c84bd30-5351-430e-a151-a7900cb3fb10","88feb594-ed86-4bf9-b1bc-6227d4b1cc58","4d8a1c40-c77a-4299-90ac-66787e0bc9ca","7b9977e9-a12f-4013-8f3d-b507a32f5007","0df27fd9-039e-4348-bb82-e1e5ddb4f4fd","7cfd2f7b-1594-42ce-a5a8-f694a26f67fb"];
 // Fixed owner videos are shipped with the site and never fetched through the runtime API.
 const staticVideoUrl=id=>"/assets/lokal-curated-videos/"+encodeURIComponent(id)+".mp4";
 const staticPreviewUrl=id=>"/assets/lokal-curated-videos/previews/"+encodeURIComponent(id)+".mp4";
 const loadPublicHeroVideo=()=>{
  const hero=document.querySelector(".hero-robot-video");
  const heroId="37c29f56-463e-4ec9-a6b4-731693b0a698";
  if(!hero||hero.dataset.videoJobId===heroId)return;
  hero.muted=true;
  hero.autoplay=true;
  hero.loop=true;
  hero.playsInline=true;
  hero.preload="metadata";
  const reveal=()=>{hero.classList.add("is-ready");hero.dataset.videoJobId=heroId};
  ["loadedmetadata","loadeddata","canplay","playing"].forEach(name=>hero.addEventListener(name,reveal,{once:true}));
  hero.addEventListener("error",()=>{hero.classList.remove("is-ready");delete hero.dataset.videoJobId;console.warn("LOKAL fixed Hero video could not be decoded",{code:hero.error?.code||null})},{once:true});
  hero.src=staticVideoUrl(heroId);
  hero.load();
  const play=hero.play();
  if(play&&typeof play.catch==="function")play.catch(()=>{});
 };
 const loadVideos=()=>{
  renderVideos(curatedVideoIds.map((id,index)=>({id,video_url:staticVideoUrl(id),preview_url:staticPreviewUrl(id),status:"completed",created_at:index})));
  loadPublicHeroVideo();
 };
 // This is an owner-curated catalog, not user history. It is rendered before auth
 // restoration and never listens to user-generation events or private history.
 try{loadVideos()}catch(error){console.error("LOKAL fixed video gallery initialization failed",error)}

}
