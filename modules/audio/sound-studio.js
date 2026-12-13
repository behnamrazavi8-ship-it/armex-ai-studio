const $ = (selector) => document.querySelector(selector);
const tasks = {
  tts: { title:"متن به گفتار", model:"#sound-tts-model", voice:"#sound-tts-voice" },
  music: { title:"تولید موسیقی", model:"#sound-music-model" },
  effects: { title:"افکت صوتی", model:"#sound-effects-model" },
  stt: { title:"گفتار به متن", model:"#sound-stt-model" },
};
const money = (value) => Number(value).toLocaleString("fa-IR",{maximumFractionDigits:0})+" تومان";
let catalogue = null, active = "tts";
const libraryKey = "lokal_sound_studio_saved_v1";
const getLibrary = () => { try { const x=JSON.parse(localStorage.getItem(libraryKey)||"[]"); return Array.isArray(x)?x:[]; } catch { return []; } };
const setLibrary = (items) => { try { localStorage.setItem(libraryKey,JSON.stringify(items.slice(0,40))); return true; } catch { return false; } };
function fillSelect(node, options, placeholder) {
  if(!node) return;
  const previous=node.value;
  node.replaceChildren();
  if(!options.length){const opt=document.createElement("option");opt.value="";opt.textContent="مدلی موجود نیست";node.append(opt);node.disabled=true;return;}
  node.disabled=false;
  options.forEach((item,index)=>{const opt=document.createElement("option");opt.value=item.value;opt.textContent=item.label;node.append(opt);});
  if(options.some(x=>x.value===previous))node.value=previous;
  else if(placeholder)node.selectedIndex=0;
}
function selectedModel(task) {
  const id=$(tasks[task].model)?.value;
  return catalogue?.tasks?.[task]?.find(x=>x.id===id)||null;
}
function fillModels() {
  for(const [task,config] of Object.entries(tasks)){
    const models=Array.isArray(catalogue?.tasks?.[task])?catalogue.tasks[task]:[];
    fillSelect($(config.model),models.map(m=>({value:m.id,label:m.name||m.id})),true);
    if(config.voice){
      const model=selectedModel(task), voices=Array.isArray(model?.voices)?model.voices:[];
      fillSelect($(config.voice),voices.map(v=>({value:v,label:v})),true);
    }
  }
  updatePrice();
}
function updatePrice(){
  const model=selectedModel(active), price=$("#sound-live-price");
  if(!price)return;
  const tariff=model?.tariffs?.find(x=>Number.isFinite(Number(x.provider_price_toman)));
  if(!tariff){price.textContent="تعرفهٔ معتبر برای این مدل اعلام نشده است.";return;}
  const base=Number(tariff.provider_price_toman), final=base+10000;
  price.textContent="هزینهٔ نهایی از "+money(final)+" · "+tariff.unit_label;
}
function renderLibrary(){
  const target=$("#sound-library-list"); if(!target)return;
  const rows=getLibrary().filter(x=>x.task===active);
  target.replaceChildren();
  if(!rows.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="هنوز موردی ذخیره نشده است.";target.append(empty);return;}
  rows.forEach(row=>{
    const item=document.createElement("div");item.className="sound-library-item";
    const title=document.createElement("strong");title.textContent=row.title;
    const date=document.createElement("small");date.textContent=new Date(row.savedAt).toLocaleString("fa-IR");
    item.append(title,date);target.append(item);
  });
}
function switchTask(task){
  if(!tasks[task])return;
  active=task;
  document.querySelectorAll("[data-sound-tab]").forEach(b=>b.classList.toggle("active",b.dataset.soundTab===task));
  document.querySelectorAll("[data-sound-panel]").forEach(p=>{const on=p.dataset.soundPanel===task;p.hidden=!on;p.classList.toggle("active",on);});
  const title=$("#sound-active-title");if(title)title.textContent=tasks[task].title;
  updatePrice();renderLibrary();
}
export function initSoundStudio(){
  const root=$("#sound-studio"); if(!root)return;
  const status=$("#sound-studio-status"), refresh=$("#sound-studio-refresh"), generate=$("#sound-generate");
  document.querySelectorAll("[data-sound-tab]").forEach(b=>b.addEventListener("click",()=>switchTask(b.dataset.soundTab)));
  Object.keys(tasks).forEach(task=>$(tasks[task].model)?.addEventListener("change",()=>{if(task==="tts")fillModels();else updatePrice();}));
  $("#sound-tts-model")?.addEventListener("change",()=>{const model=selectedModel("tts");fillSelect($("#sound-tts-voice"),(model?.voices||[]).map(v=>({value:v,label:v})),true);updatePrice();});
  $("#sound-save-draft")?.addEventListener("click",()=>{
    const model=selectedModel(active), input=active==="tts"?"#sound-tts-text":active==="music"?"#sound-music-prompt":active==="effects"?"#sound-effects-prompt":null;
    const content=input?$(input)?.value?.trim()||"":$("#sound-stt-file")?.files?.[0]?.name||"تنظیمات گفتار به متن";
    const title=model?.name||tasks[active].title;
    const rows=getLibrary();rows.unshift({task:active,title,content:content.slice(0,500),savedAt:new Date().toISOString()});
    const ok=setLibrary(rows), message=$("#sound-job-status");
    if(message)message.textContent=ok?"تنظیمات این استودیو در بخش ذخیره‌های من ثبت شد.":"ذخیره‌سازی در این مرورگر در دسترس نیست.";
    renderLibrary();
  });
  $("#sound-library-refresh")?.addEventListener("click",renderLibrary);
  if(generate){generate.disabled=true;generate.title="اتصال امن API و سامانهٔ اعتبار هنوز پیاده‌سازی نشده است.";}
  const load=async()=>{
    if(refresh)refresh.disabled=true;
    if(status)status.textContent="در حال دریافت کاتالوگ زندهٔ ژرف…";
    try{
      const response=await fetch("/api/audio-catalog",{headers:{Accept:"application/json"},cache:"no-store"});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||result.success!==true||!result.tasks)throw new Error(result.error||"دریافت مدل‌ها ناموفق بود.");
      catalogue=result;fillModels();
      if(status)status.textContent="مدل‌ها به‌روز شدند.";
    }catch(error){if(status)status.textContent=String(error?.message||"اتصال به کاتالوگ برقرار نشد.");}
    finally{if(refresh)refresh.disabled=false;}
  };
  refresh?.addEventListener("click",()=>void load());
  switchTask("tts");renderLibrary();void load();
}
