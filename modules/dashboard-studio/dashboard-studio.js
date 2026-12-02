
const TEMPLATES = [
 {type:"image",title:"تبلیغ محصول",desc:"محصول با نورپردازی تبلیغاتی و پس‌زمینه حرفه‌ای",style:"تبلیغاتی و تجاری",prompt:"یک تصویر تبلیغاتی حرفه‌ای از محصول اصلی با نورپردازی استودیویی دقیق، پس‌زمینه مینیمال و لوکس، ترکیب‌بندی تمیز و جزئیات واقعی بساز."},
 {type:"image",title:"پرتره سینمایی",desc:"پرتره واقع‌گرایانه با نور و عمق سینمایی",style:"سینمایی و واقع‌گرایانه",prompt:"یک پرتره سینمایی واقع‌گرایانه با نور جانبی نرم، عمق میدان کم، بافت طبیعی پوست و رنگ‌بندی حرفه‌ای خلق کن."},
 {type:"image",title:"پس‌زمینه سفید",desc:"سوژه واضح روی پس‌زمینه سفید یکدست",style:"مینیمال و مدرن",prompt:"پس‌زمینه تصویر را کاملاً سفید و یکدست کن؛ سوژه اصلی، تناسبات و تمام جزئیات مهم آن بدون تغییر حفظ شوند."},
 {type:"video",title:"حرکت سینمایی دوربین",desc:"حرکت آرام دوربین به سمت سوژه",prompt:"دوربین به‌آرامی به سوژه نزدیک شود؛ حرکت نرم و پیوسته باشد، عمق صحنه حفظ شود و نورپردازی سینمایی طبیعی باقی بماند."},
 {type:"video",title:"معرفی محصول",desc:"نمایش تدریجی محصول با حرکت نرم دوربین",prompt:"یک ویدئوی تبلیغاتی کوتاه بساز؛ دوربین با حرکت کنترل‌شده از نمای باز به نمای نزدیک محصول برسد، بازتاب نور طبیعی باشد و شکل محصول تغییر نکند."},
 {type:"video",title:"جان‌بخشی به صحنه",desc:"حرکت طبیعی محیط و عناصر پس‌زمینه",prompt:"سوژه اصلی ثابت و قابل تشخیص بماند؛ فقط عناصر محیط مانند نور، ابرها، برگ‌ها یا پارچه با حرکت طبیعی و ظریف جان بگیرند."}
];
const INSPIRATION = [
 {type:"image",title:"نورپردازی لوکس",desc:"ایده‌ای برای معرفی محصول با نور گرم و پس‌زمینه تیره",prompt:"یک تصویر تبلیغاتی لوکس با نور گرم کناری، پس‌زمینه تیره و تمرکز کامل روی محصول خلق کن."},
 {type:"image",title:"شهر در شب",desc:"فضای شهری بارانی با انعکاس نورهای نئون",prompt:"یک خیابان شهری بارانی در شب با انعکاس نورهای نئون روی آسفالت، عمق سینمایی و جزئیات واقع‌گرایانه بساز."},
 {type:"video",title:"حرکت نرم دوربین",desc:"حرکت آرام دوربین به دور سوژه",prompt:"دوربین با سرعت کم و حرکت نرم به دور سوژه بچرخد؛ سوژه در تمام مدت واضح و با تناسبات ثابت باقی بماند."},
 {type:"video",title:"طلوع در طبیعت",desc:"تغییر آرام نور و حرکت طبیعی محیط",prompt:"نور طلوع به‌آرامی در صحنه افزایش یابد؛ حرکت ابرها و پوشش گیاهی طبیعی و ظریف باشد و دوربین ثابت بماند."},
 {type:"image",title:"پرتره دراماتیک",desc:"پرتره با سایه‌های کنترل‌شده و عمق میدان",prompt:"یک پرتره دراماتیک واقع‌گرایانه با سایه‌های کنترل‌شده، جزئیات طبیعی و پس‌زمینه خارج از فوکوس خلق کن."},
 {type:"video",title:"نمای معرفی برند",desc:"نمای نزدیک و آرام برای معرفی هویت بصری",prompt:"دوربین به‌آرامی به سمت سوژه حرکت کند؛ نور نرم و بازتاب‌ها کنترل‌شده باشند و نوشته‌ها یا نشانه‌ها تغییر شکل ندهند."}
];

export function initDashboardStudio({supabase,callArmexApi}) {
 const home=document.querySelector("#page-home");
 if(!home||home.dataset.studioReady==="true")return;
 const toolsPanel=home.querySelector(".panel");
 if(!toolsPanel)return;
 home.dataset.studioReady="true";
 const hub=document.createElement("section");
 hub.className="lokal-creative-hub panel";
 hub.innerHTML='<div class="lokal-hub-head"><div><span class="eyebrow">LOKAL CREATIVE STUDIO</span><h2>از ایده تا خلق اثر</h2><p>قالب انتخاب کن، از نمونه‌ها الهام بگیر و پروژه‌هایت را ادامه بده.</p></div></div><div class="lokal-hub-grid"><button class="lokal-hub-card" type="button" data-open-studio="templates"><span class="lokal-hub-icon">✦</span><strong>قالب‌ها و ایده‌های آماده</strong><small>پرامپت‌های شروع سریع برای تصویر و ویدئو</small><em>مشاهده قالب‌ها ←</em></button><button class="lokal-hub-card" type="button" data-open-studio="inspiration"><span class="lokal-hub-icon">▧</span><strong>گالری الهام‌بخش</strong><small>ایده‌های تصویری و حرکتی برای شروع یک اثر تازه</small><em>گشت‌وگذار در ایده‌ها ←</em></button><button class="lokal-hub-card" type="button" data-open-studio="director"><span class="lokal-hub-icon">◉</span><strong>استودیوی کارگردانی</strong><small>توصیف زاویه، لنز و حرکت دوربین برای ویدئو</small><em>ورود به استودیو ←</em></button><button class="lokal-hub-card" type="button" data-open-studio="recent"><span class="lokal-hub-icon">▤</span><strong>آثار و پروژه‌های اخیر</strong><small>بازگشت به پروژه‌ها و خروجی‌های ذخیره‌شده</small><em>مشاهده آثار ←</em></button></div>';
 toolsPanel.insertAdjacentElement("afterend",hub);
 const overlay=document.createElement("div");
 overlay.className="lokal-studio-overlay";overlay.hidden=true;
 overlay.innerHTML='<section class="lokal-studio-window" role="dialog" aria-modal="true" aria-labelledby="lokalStudioTitle" tabindex="-1"><header class="lokal-studio-window-head"><div class="lokal-studio-window-title"><span>LOKAL AI · CREATIVE WORKSPACE</span><h2 id="lokalStudioTitle">استودیوی خلاقیت</h2></div><button class="lokal-studio-close" type="button" aria-label="بستن پنجره">×</button></header><div class="lokal-studio-window-body" id="lokalStudioBody"></div></section>';
 document.body.append(overlay);
 const body=overlay.querySelector("#lokalStudioBody"),title=overlay.querySelector("#lokalStudioTitle"),closeButton=overlay.querySelector(".lokal-studio-close");
 let previousFocus=null,activeFilter="all";
 const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
 const button=(text,fn,cls="btn")=>{const b=make("button",cls,text);b.type="button";b.addEventListener("click",fn);return b};
 const close=()=>{overlay.hidden=true;document.body.style.overflow="";if(previousFocus)previousFocus.focus()};
 const open=kind=>{previousFocus=document.activeElement;activeFilter="all";render(kind);overlay.hidden=false;document.body.style.overflow="hidden";closeButton.focus()};
 const routeTo=page=>{close();window.lokalShowPage?.(page)};
 const applyPrompt=(type,prompt,style="")=>{
  if(type==="video"){const f=document.querySelector("#video-prompt");if(f)f.value=prompt;routeTo("video");return}
  if(type==="chat"){const f=document.querySelector("#chat-input");if(f)f.value=prompt;routeTo("chat");return}
  const idea=document.querySelector("#idea"),kind=document.querySelector("#contentType"),styleField=document.querySelector("#style");
  if(idea)idea.value=prompt;if(kind)kind.value="image";
  if(style&&styleField){const opt=Array.from(styleField.options).find(o=>o.textContent.includes(style));if(opt)styleField.value=opt.value}
  routeTo("prompt");
 };
 const filters=(wrap,refresh)=>{
  const row=make("div","lokal-studio-filters");
  [["all","همه"],["image","تصویر"],["video","ویدئو"]].forEach(([value,label])=>row.append(button(label,()=>{activeFilter=value;refresh();},"lokal-studio-filter")));
  wrap.append(row);
 };
 const renderCards=(items,cls)=>{
  body.replaceChildren();body.append(make("p","lokal-studio-intro",cls==="lokal-template-grid"?"یک قالب را انتخاب کن؛ متن آماده در ابزار مربوط قرار می‌گیرد و می‌توانی قبل از اجرا آن را تغییر بدهی.":"این‌ها ایده‌های شروع هستند، نه خروجی‌های ساختگی؛ با انتخاب هرکدام، توضیح آن وارد ابزار مربوط می‌شود."));
  const wrap=make("div",""),grid=make("div",cls);
  const refresh=()=>{
   grid.replaceChildren();
   wrap.querySelectorAll(".lokal-studio-filter").forEach((b,i)=>b.setAttribute("aria-pressed",String(["all","image","video"][i]===activeFilter)));
   items.filter(x=>activeFilter==="all"||x.type===activeFilter).forEach((item,index)=>{
    const card=make("article",cls==="lokal-template-grid"?"lokal-template-card":"lokal-inspiration-card");
    const art=make("div",cls==="lokal-template-grid"?"lokal-template-art":"lokal-inspiration-art");
    art.style.backgroundImage="radial-gradient(ellipse at "+(25+index*9)+"% 25%,#ff9b6555,transparent 36%),linear-gradient("+(125+index*13)+"deg,#3b3330,#151a20 62%,#0b0f13)";
    const copy=make("div",cls==="lokal-template-grid"?"lokal-template-copy":"lokal-inspiration-copy");
    copy.append(make("strong","",item.title),make("p","",item.desc));
    copy.append(button(cls==="lokal-template-grid"?"استفاده از قالب":"استفاده از ایده",()=>applyPrompt(item.type,item.prompt,item.style||""),"btn btn-small"));
    card.append(art,copy);grid.append(card);
   });
  };
  filters(wrap,refresh);wrap.append(grid);body.append(wrap);refresh();
  if(cls==="lokal-template-grid")body.append(make("div","lokal-studio-note","قالب‌ها نقطه شروع هستند؛ قبل از ارسال می‌توانی متن را ویرایش کنی. انتخاب قالب به‌تنهایی هیچ اعتباری مصرف نمی‌کند."));
 };
 const renderDirector=()=>{
  body.replaceChildren();body.append(make("p","lokal-studio-intro","زاویه دید، حس لنز و حرکت دوربین را انتخاب کن تا به زبان طبیعی به توضیح ویدئو اضافه شوند."));
  const fields=make("div","lokal-director-grid"),sets=[
   ["angle","زاویه دوربین",[["eye","هم‌سطح چشم"],["low","زاویه پایین"],["high","زاویه بالا"],["top","نمای عمودی از بالا"],["close","نمای نزدیک"]]],
   ["lens","حس لنز",[["35","لنز ۳۵ میلی‌متری"],["50","لنز ۵۰ میلی‌متری"],["85","لنز پرتره ۸۵ میلی‌متری"],["wide","لنز واید"],["macro","ماکرو"]]],
   ["move","حرکت دوربین",[["push","حرکت آرام به جلو"],["orbit","چرخش نرم دور سوژه"],["pan","پن افقی آرام"],["tilt","حرکت عمودی آرام"],["static","دوربین ثابت"]]]
  ],selects={};
  sets.forEach(([id,label,items])=>{const w=make("div","lokal-director-field"),l=make("label","",label),s=make("select");s.id="lokal-director-"+id;items.forEach(([v,t])=>{const o=make("option","",t);o.value=v;s.append(o)});w.append(l,s);fields.append(w);selects[id]=s});
  const preview=make("div","lokal-director-preview");
  const build=()=>{const parts=sets.map(([id,,items])=>items.find(x=>x[0]===selects[id].value)?.[1]).filter(Boolean);preview.textContent="دستور پیشنهادی برای پرامپت ویدئو: "+parts.join("؛ ")+". حرکت طبیعی، پیوسته و بدون تغییر ناخواسته در سوژه."};
  Object.values(selects).forEach(s=>s.addEventListener("change",build));build();body.append(fields,preview);
  body.append(make("div","lokal-studio-note","نکته فنی: اتصال فعلی Wan 2.2 متن پرامپت و حالت سینمایی را دریافت می‌کند؛ این انتخاب‌ها به متن توصیفی تبدیل می‌شوند و پارامتر مستقل دوربین یا لنز در API نیستند."));
  const actions=make("div","lokal-studio-actions");
  actions.append(button("افزودن به استودیوی ویدئو",()=>{const f=document.querySelector("#video-prompt");if(f)f.value=[f.value.trim(),preview.textContent.replace("دستور پیشنهادی برای پرامپت ویدئو: ","")].filter(Boolean).join("\n\n");routeTo("video")},"btn"));
  actions.append(button("پاک کردن توضیح",()=>{const f=document.querySelector("#video-prompt");if(f)f.value="";},"btn btn-ghost"));body.append(actions);
 };
 const renderRecent=async()=>{
  body.replaceChildren();body.append(make("p","lokal-studio-intro","پروژه‌ها و خروجی‌های اخیر حساب تو از سرویس‌های خصوصی خوانده می‌شوند."));
  const list=make("div","lokal-recent-list");list.append(make("div","lokal-recent-empty","در حال دریافت آثار اخیر…"));body.append(list);
  const records=[];
  try{const local=JSON.parse(localStorage.getItem("lokal_ai_projects_v2")||"[]");if(Array.isArray(local))local.slice(0,8).forEach(x=>records.push({kind:"project",title:x.title||"پروژه ذخیره‌شده",description:x.prompt||"",page:"projects"}))}catch{}
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(session){
    const cloudProjects=await supabase.from("lokal_user_projects").select("id,title,prompt,created_at").eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(8);
    if(!cloudProjects.error&&Array.isArray(cloudProjects.data))cloudProjects.data.forEach(x=>records.push({kind:"project",title:x.title||"پروژه ذخیره‌شده",description:x.prompt||"",page:"projects"}));
    const results=await Promise.allSettled([callArmexApi(session,"?action=images"),callArmexApi(session,"?action=alpha_video_history")]);
    if(results[0].status==="fulfilled"&&Array.isArray(results[0].value.images))results[0].value.images.slice(0,6).forEach(x=>records.push({kind:"image",title:"تصویر تولیدشده",description:x.prompt||"خروجی Image Studio",url:x.image_url,page:"image"}));
    if(results[1].status==="fulfilled"&&Array.isArray(results[1].value.jobs))results[1].value.jobs.slice(0,6).forEach(x=>records.push({kind:"video",title:"ویدئوی Wan 2.2",description:x.prompt||"خروجی Video Studio",url:x.video_url,page:"video"}));
   }
  }catch{}
  list.replaceChildren();
  if(!records.length)list.append(make("div","lokal-recent-empty","هنوز اثر یا پروژه‌ای برای نمایش وجود ندارد. پس از ساخت اولین خروجی، این بخش به‌روز می‌شود."));
  records.slice(0,12).forEach(item=>{
   const card=make("article","lokal-recent-card"),thumb=make("div","lokal-recent-thumb",item.kind==="image"?"▧":item.kind==="video"?"▶":"✦");
   if(item.kind==="image"&&item.url){const img=make("img");img.src=item.url;img.alt="تصویر اخیر";img.loading="lazy";thumb.replaceChildren(img)}
   if(item.kind==="video"&&item.url){const v=make("video");v.src=item.url;v.muted=true;v.playsInline=true;v.preload="metadata";thumb.replaceChildren(v)}
   const copy=make("div","lokal-recent-copy");copy.append(make("strong","",item.title),make("p","",String(item.description).slice(0,150)));
   card.append(thumb,copy,button("باز کردن",()=>routeTo(item.page),"btn btn-small btn-ghost"));list.append(card);
  });
 };
 const render=kind=>{
  body.replaceChildren();
  if(kind==="templates"){title.textContent="قالب‌ها و ایده‌های آماده";renderCards(TEMPLATES,"lokal-template-grid")}
  else if(kind==="inspiration"){title.textContent="گالری الهام‌بخش";renderCards(INSPIRATION,"lokal-inspiration-grid")}
  else if(kind==="director"){title.textContent="استودیوی کارگردانی";renderDirector()}
  else{title.textContent="آثار و پروژه‌های اخیر";void renderRecent()}
 };
 hub.addEventListener("click",e=>{const b=e.target.closest("[data-open-studio]");if(b)open(b.dataset.openStudio)});
 closeButton.addEventListener("click",close);
 overlay.addEventListener("click",e=>{if(e.target===overlay)close()});
 document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!overlay.hidden)close()});
}
