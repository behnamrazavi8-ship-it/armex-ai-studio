const $=(s)=>document.querySelector(s);
const tasks={tts:{title:"متن به گفتار",model:"#sound-tts-model"},music:{title:"تولید موسیقی",model:"#sound-music-model"},effects:{title:"افکت صوتی",model:"#sound-effects-model"},stt:{title:"گفتار به متن",model:"#sound-stt-model"}};
const fmt=n=>Number(n).toLocaleString("fa-IR",{maximumFractionDigits:0});
const money=n=>fmt(n)+" تومان";
let catalogue=null,active="tts",supabase=null,callApi=null,loadWallet=null,quote=null,quoteBusy=false,serverRows=[],sttDurationSeconds=0;
const libraryKey="lokal_sound_studio_saved_v2";
const getSaved=()=>{try{const x=JSON.parse(localStorage.getItem(libraryKey)||"[]");return Array.isArray(x)?x:[]}catch{return[]}};
const saveSaved=x=>{try{localStorage.setItem(libraryKey,JSON.stringify(x.slice(0,40)));return true}catch{return false}};
const optionsOf=v=>{if(Array.isArray(v))return v.map(x=>String(typeof x==="object"&&x?(x.value??x.name??""):x)).filter(Boolean);if(v&&typeof v==="object")for(const k of ["enum","options","values","allowed_values"])if(Array.isArray(v[k]))return optionsOf(v[k]);return[]};
const modelFor=t=>catalogue?.tasks?.[t]?.find(x=>x.id===$(tasks[t].model)?.value)||null;
function fillSelect(node,values,empty="گزینه‌ای موجود نیست"){
 if(!node)return;const previous=node.value;node.replaceChildren();
 if(!values.length){const o=document.createElement("option");o.value="";o.textContent=empty;node.append(o);node.disabled=true;return;}
 values.forEach(v=>{const o=document.createElement("option");o.value=String(v.value??v);o.textContent=String(v.label??v.value??v);node.append(o)});
 node.disabled=false;if(values.some(v=>String(v.value??v)===previous))node.value=previous;
}

function renderPersianModels(){
 const target=$("#sound-persian-model-list");if(!target)return;target.replaceChildren();
 const verified=[{id:"elevenlabs-tts-v4-turbo",voice:"Aria",sampleCost:11247,evidence:"تست واقعی موفق در LOKAL AI"}];
 const available=verified.map(item=>({item,model:catalogue?.tasks?.tts?.find(model=>model.id===item.id)})).filter(row=>row.model);
 if(!available.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="فعلاً هیچ مدل دیگری با شواهد کافی برای فارسی تأیید نشده است.";target.append(empty);return;}
 available.forEach(({item,model})=>{
  const card=document.createElement("article");card.className="pricing-card";
  const name=document.createElement("strong");name.textContent=model.name||model.id;
  const voice=document.createElement("p");voice.textContent="صدای آزموده‌شده: "+item.voice;
  const evidence=document.createElement("small");evidence.textContent=item.evidence;
  const sample=document.createElement("p");sample.textContent="آخرین هزینهٔ تست موفق: "+money(item.sampleCost)+" (مربوط به همان متن و تنظیمات)";
  const price=document.createElement("p");price.className="sound-language-note";price.textContent="قیمت نهایی درخواست جدید پس از واردکردن متن، به‌صورت زنده محاسبه می‌شود.";
  const choose=document.createElement("button");choose.type="button";choose.className="btn btn-ghost btn-small";choose.textContent="انتخاب این مدل";
  choose.addEventListener("click",()=>{const select=$("#sound-tts-model");if(select){select.value=item.id;select.dispatchEvent(new Event("change",{bubbles:true}));}const voiceSelect=$("#sound-tts-voice");if(voiceSelect&&[...voiceSelect.options].some(option=>option.value===item.voice))voiceSelect.value=item.voice;fillVoices();if(voiceSelect&&[...voiceSelect.options].some(option=>option.value===item.voice))voiceSelect.value=item.voice;updatePrice();});
  card.append(name,voice,evidence,sample,price,choose);target.append(card);
 });
}

function fillModels(){
 for(const [t,c] of Object.entries(tasks)){
  const models=[...(catalogue?.tasks?.[t]||[])];if(t==="tts")models.sort((a,b)=>({confirmed_by_catalog:0,unconfirmed:1,not_listed:2}[a.persian_support]??1)-({confirmed_by_catalog:0,unconfirmed:1,not_listed:2}[b.persian_support]??1));fillSelect($(c.model),models.map(m=>({value:m.id,label:(m.name||m.id)+(t==="tts"?(m.persian_support==="confirmed_by_catalog"?" · فارسی تأییدشده":m.persian_support==="not_listed"?" · فارسی اعلام‌نشده":" · فارسی نامشخص"):"")})));
 }
 fillVoices();for(const task of ["music","effects","stt"])syncTaskControls(task);renderPersianModels();updatePrice();
}
function fillVoices(){
 const model=modelFor("tts"),params=model?.params||{},voices=optionsOf(params.voice||params.voices||model?.voices);
 const voiceDetails=Array.isArray(model?.voice_details)?model.voice_details:[];
 const voiceOptions=voiceDetails.length?voiceDetails.map(v=>({value:v.name,label:[v.name,v.gender==="female"?"زن":v.gender==="male"?"مرد":v.gender,v.accent].filter(Boolean).join(" · ")})):voices;
 fillSelect($("#sound-tts-voice"),voiceOptions);
 const note=$("#sound-tts-language-note");
 if(note)note.textContent=model?.persian_support==="confirmed_by_catalog"?"پشتیبانی فارسی در کاتالوگ این مدل تأیید شده است.":model?.persian_support==="not_listed"?"پشتیبانی فارسی در مشخصات کاتالوگ اعلام نشده است.":"پشتیبانی فارسی برای این مدل هنوز تأیید نشده است.";
 const durationSelect=$("#sound-tts-duration"),perSecondTts=Array.isArray(model?.tariffs)&&model.tariffs.some(t=>t.pricing_basis==="per_second");
 if(durationSelect?.parentElement)durationSelect.parentElement.hidden=!perSecondTts;
 const ttsDurations=optionsOf(params.duration_seconds||params.duration);if(perSecondTts&&ttsDurations.length)fillSelect(durationSelect,ttsDurations);
 const formats=optionsOf(params.response_format||params.format||params.output_format);
 if(formats.length)fillSelect($("#sound-tts-format"),formats);
 const languageSelect=$("#sound-tts-language"),languages=optionsOf(params.language||model?.languages);
 if(languageSelect){fillSelect(languageSelect,[{value:"",label:"خودکار"},...languages.map(v=>({value:v,label:v==="fa"||v==="fa-IR"?"فارسی":v}))]);if(languageSelect.parentElement)languageSelect.parentElement.hidden=!languages.length;}
 const speedOptions=optionsOf(params.speed),speedSelect=$("#sound-tts-speed");
 if(speedOptions.length)fillSelect(speedSelect,speedOptions);
 else if(params.speed&&Number.isFinite(Number(params.speed.min))&&Number.isFinite(Number(params.speed.max))){
  const min=Number(params.speed.min),max=Number(params.speed.max);fillSelect(speedSelect,[min,Math.min(max,Math.max(min,1)),max]);
 }
 if(speedSelect?.parentElement)speedSelect.parentElement.hidden=!params.speed;
 const volume=$("#sound-tts-volume");if(volume?.parentElement)volume.parentElement.hidden=!params.volume;
}
function syncTaskControls(task){
 const model=modelFor(task),params=model?.params||{};
 const volume=$("#sound-"+task+"-volume");if(volume?.parentElement)volume.parentElement.hidden=!params.volume;
 if(task==="music"||task==="effects"){
  const duration=$("#sound-"+task+"-duration"),values=optionsOf(params.duration_seconds||params.duration);
  if(values.length)fillSelect(duration,values);
  const formats=optionsOf(params.response_format||params.format||params.output_format);
  const format=$("#sound-"+task+"-format");if(formats.length)fillSelect(format,formats);
 }
 if(task==="stt"){
  const language=$("#sound-stt-language"),languages=optionsOf(params.language);
  if(language&&languages.length){const prior=language.value;language.replaceChildren();const auto=document.createElement("option");auto.value="auto";auto.textContent="تشخیص خودکار";language.append(auto);languages.forEach(v=>{const o=document.createElement("option");o.value=v;o.textContent=v;language.append(o)});if(languages.includes(prior))language.value=prior;}
 }
}
function setStatus(message){const n=$("#sound-job-status");if(n)n.textContent=message;}
function setProgress(value,visible=true){const wrap=$("#sound-progress"),bar=$("#sound-progress-bar");if(wrap)wrap.hidden=!visible;if(bar&&Number.isFinite(Number(value)))bar.style.width=Math.max(0,Math.min(100,Number(value)))+"%";}
function renderLibrary(){
 const target=$("#sound-library-list");if(!target)return;target.replaceChildren();
 const rows=[...serverRows.filter(x=>x.task===active),...getSaved().filter(x=>x.task===active)];
 if(!rows.length){const e=document.createElement("div");e.className="empty";e.textContent="هنوز خروجی‌ای ذخیره نشده است.";target.append(e);return;}
 rows.forEach(row=>{
  const item=document.createElement("div");item.className="sound-library-item";
  const title=document.createElement("strong");title.textContent=row.title||row.model||tasks[row.task].title;
  const meta=document.createElement("small");const dateValue=row.savedAt||row.created_at;const dateLabel=dateValue?new Date(dateValue).toLocaleString("fa-IR"):"";const statusLabel=({processing:"در حال تولید",queued:"در صف",submitting:"در حال ارسال",submission_unknown:"نیازمند پیگیری",billing_review:"در حال بررسی تسویه",failed:"ناموفق",canceled:"لغوشده",completed:"تکمیل‌شده"})[row.status]||"ذخیره‌شده";meta.textContent=[dateLabel,statusLabel,row.final_cost_toman?money(row.final_cost_toman):""].filter(Boolean).join(" · ");
  item.append(title,meta);
  if(row.audioUrl||row.audio_url){const a=document.createElement("audio");a.controls=true;a.preload="none";a.src=row.audioUrl||row.audio_url;a.style.width="100%";item.append(a);}
  if(row.transcript||row.transcript_text){const p=document.createElement("p");p.textContent=row.transcript||row.transcript_text;p.style.whiteSpace="pre-wrap";item.append(p);}
  target.append(item);
 });
}
async function refreshHistory(){
 try{const session=await currentSession();const result=await callApi(session,"?action=zharf_audio_history");if(result.success&&Array.isArray(result.jobs)){serverRows=result.jobs.map(x=>({...x,audioUrl:x.audio_url,title:x.model||tasks[x.task]?.title}));renderLibrary();}}
 catch(error){console.warn("Sound Studio history refresh failed",error?.message||"unknown");}
}
function storeOutput(job){
 const rows=getSaved();rows.unshift({task:active,title:modelFor(active)?.name||tasks[active].title,audioUrl:job.audio_url||"",transcript:job.transcript||"",savedAt:new Date().toISOString(),jobId:job.id});
 saveSaved(rows);renderLibrary();
}
function showOutput(job){
 const box=$("#sound-output");if(!box)return;box.hidden=false;box.replaceChildren();
 if(job.audio_url){const audio=document.createElement("audio");audio.controls=true;audio.autoplay=false;audio.src=job.audio_url;audio.style.width="100%";box.append(audio);
  const a=document.createElement("a");a.href=job.audio_url;a.download="lokal-ai-audio."+((job.mime_type||"audio/mpeg").includes("wav")?"wav":"mp3");a.textContent="دانلود فایل صوتی";a.className="btn btn-ghost";a.style.display="inline-block";a.style.marginTop="12px";box.append(a);
 }
 if(job.transcript){const p=document.createElement("p");p.textContent=job.transcript;p.style.whiteSpace="pre-wrap";box.append(p);
  const b=document.createElement("button");b.type="button";b.className="btn btn-ghost btn-small";b.textContent="کپی متن";b.addEventListener("click",()=>navigator.clipboard?.writeText(job.transcript).then(()=>setStatus("متن کپی شد.")));box.append(b);
 }
 storeOutput(job);
}
async function currentSession(){const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("برای استفاده از استودیوی صدا وارد حساب کاربری شو.");return session;}
async function getQuote(task){
 const model=modelFor(task);if(!model)return null;
 const text=task==="tts"?$("#sound-tts-text")?.value||"":task==="music"?$("#sound-music-prompt")?.value||"":task==="effects"?$("#sound-effects-prompt")?.value||"":"";
 const duration=Number(task==="music"?$("#sound-music-duration")?.value:task==="effects"?$("#sound-effects-duration")?.value:task==="stt"?sttDurationSeconds:task==="tts"&&model?.tariffs?.some(t=>t.pricing_basis==="per_second")?$("#sound-tts-duration")?.value:0);
 const result=await callApi(await currentSession(),"",{action:"zharf_audio_quote",task,model:model.id,text,duration_seconds:duration,voice:$("#sound-tts-voice")?.value||""});
 return result;
}
async function updatePrice(){
 const node=$("#sound-live-price");if(!node)return;quote=null;
 try{
  const q=await getQuote(active);quote=q;
  node.textContent=q?.price_toman?money(q.price_toman):"متن یا تنظیمات را وارد کن تا قیمت محاسبه شود.";
 }catch(e){node.textContent=e?.message||"تعرفه در دسترس نیست.";}
}
function switchTask(task){
 if(!tasks[task])return;active=task;
 document.querySelectorAll("[data-sound-tab]").forEach(b=>b.classList.toggle("active",b.dataset.soundTab===task));
 document.querySelectorAll("[data-sound-panel]").forEach(p=>{const on=p.dataset.soundPanel===task;p.hidden=!on;p.classList.toggle("active",on)});
 const title=$("#sound-active-title");if(title)title.textContent=tasks[task].title;
 const out=$("#sound-output");if(out)out.hidden=true;
 updatePrice();renderLibrary();
}
async function audioDuration(file){
 return new Promise((resolve,reject)=>{const audio=document.createElement("audio"),url=URL.createObjectURL(file);audio.preload="metadata";audio.onloadedmetadata=()=>{const d=audio.duration;URL.revokeObjectURL(url);resolve(Number.isFinite(d)?Math.ceil(d):0)};audio.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("مدت فایل صوتی خوانده نشد."))};audio.src=url;});
}
async function uploadAudio(session,file){
 const reservation=await callApi(session,"",{action:"zharf_audio_upload",size_bytes:file.size,mime_type:file.type});
 if(!reservation.success||!reservation.path||!reservation.token)throw new Error(reservation.error||"مجوز بارگذاری فایل صادر نشد.");
 const {error}=await supabase.storage.from(reservation.bucket).uploadToSignedUrl(reservation.path,reservation.token,file,{contentType:file.type});
 if(error)throw new Error("بارگذاری فایل صوتی ناموفق بود: "+error.message);
 return reservation.path;
}
async function poll(jobId,session){
 setProgress(4,true);
 const labels={queued:"در صف تولید…",running:"در حال تولید صدا…",processing:"در حال تولید صدا…"};
 for(let attempt=0;attempt<120;attempt++){
  await new Promise(resolve=>setTimeout(resolve,3000));
  const result=await callApi(session,"?action=zharf_audio_status&job_id="+encodeURIComponent(jobId));
  if(!result.success||!result.job)throw new Error(result.error||"وضعیت تولید دریافت نشد.");
  const job=result.job;
  if(Number.isFinite(Number(job.progress_percent)))setProgress(Number(job.progress_percent),true);else setProgress(24,true);
  if(job.status==="completed"){setProgress(100,true);setStatus("تولید کامل شد؛ فایل در کتابخانه ذخیره شد. هزینه نهایی: "+money(job.final_cost_toman||0));showOutput(job);await loadWallet?.(session);await refreshHistory();return;}
  if(["failed","canceled"].includes(job.status))throw new Error(job.refunded?"تولید ناموفق بود؛ اعتبار به کیف پول برگشت.":"تولید ناموفق بود؛ وضعیت بازگشت اعتبار در حال بررسی است.");
  if(job.status==="billing_review")throw new Error("فایل تولید شده اما تسویهٔ هزینه نیازمند بررسی است؛ رزرو اعتبار حفظ شده است.");
  if(job.status==="submission_unknown")throw new Error("پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شده است. درخواست را دوباره نفرست.");
  setStatus(labels[job.status]||"در حال پیگیری پردازش…");
 }
 throw new Error("زمان پیگیری به پایان رسید؛ درخواست در کتابخانهٔ پردازش‌ها باقی می‌ماند و می‌توان وضعیتش را دوباره بررسی کرد.");
}
async function checkApiReady(){
 const button=$("#sound-generate");
 if(button)button.disabled=true;
 try{
  const session=await currentSession();
  const result=await callApi(session,"?action=zharf_audio_health");
  if(result?.success===true&&result.audio_enabled===true){
   if(button)button.disabled=false;
   const status=$("#sound-job-status");if(status)status.textContent="اتصال امن ژرف فعال است؛ آمادهٔ تولید.";
  }else{
   const messages={provider_key_missing:"کلید امن ژرف در سرور تنظیم نشده است.",audio_schema_missing:"ساختار امن ذخیره و کیف پول صدا هنوز در دیتابیس فعال نشده است.",audio_storage_missing:"فضای ذخیره‌سازی خصوصی صدا هنوز آماده نیست."};
   const status=$("#sound-job-status");if(status)status.textContent=messages[result?.code]||"نسخهٔ جدید سرویس تولید صدا هنوز فعال نشده است؛ تولید تا فعال شدن اتصال غیرفعال است.";
  }
 }catch{
  const status=$("#sound-job-status");if(status)status.textContent="برای فعال‌سازی تولید، ابتدا وارد حساب کاربری شو.";
 }
}
async function generate(){
 const button=$("#sound-generate");if(button)button.disabled=true;
 try{
  const session=await currentSession(),model=modelFor(active);if(!model)throw new Error("مدل معتبری انتخاب نشده است.");
  const text=active==="tts"?$("#sound-tts-text")?.value.trim():active==="music"?$("#sound-music-prompt")?.value.trim():active==="effects"?$("#sound-effects-prompt")?.value.trim():"";
  let body={action:"create_zharf_audio",task:active,model:model.id,request_id:crypto.randomUUID()};
  if(active==="tts"){if(!text)throw new Error("متن را وارد کن.");body={...body,text,voice:$("#sound-tts-voice")?.value||"",response_format:$("#sound-tts-format")?.value||"mp3",language:$("#sound-tts-language")?.value||"",duration_seconds:model.tariffs?.some(t=>t.pricing_basis==="per_second")?Number($("#sound-tts-duration")?.value||15):0,speed:Number($("#sound-tts-speed")?.value||1),volume:Number($("#sound-tts-volume")?.value??100)};}
  if(active==="music"||active==="effects"){if(!text)throw new Error("شرح تولید را وارد کن.");body={...body,text:active==="music"?($("#sound-music-style")?.value||"")+" · "+text:text,duration_seconds:Number(active==="music"?$("#sound-music-duration")?.value:$("#sound-effects-duration")?.value),response_format:$("#sound-"+active+"-format")?.value||"mp3",volume:Number($("#sound-"+active+"-volume")?.value??100),instrumental:$("#sound-music-instrumental")?.checked===true};}
  if(active==="stt"){
   const file=$("#sound-stt-file")?.files?.[0];if(!file)throw new Error("فایل صوتی را انتخاب کن.");
   if(file.size>25*1024*1024)throw new Error("حداکثر حجم فایل ۲۵ مگابایت است.");
   setStatus("در حال بررسی مدت و بارگذاری امن فایل…");const duration=await audioDuration(file);if(!duration||duration>3600)throw new Error("مدت فایل باید حداکثر یک ساعت باشد.");
   const path=await uploadAudio(session,file);
   body={...body,input_audio_path:path,mime_type:file.type,duration_seconds:duration,language:$("#sound-stt-language")?.value==="auto"?"":$("#sound-stt-language")?.value||""};
  }
  const q=await callApi(session,"",{action:"zharf_audio_quote",task:active,model:model.id,text:body.text||"",duration_seconds:body.duration_seconds||0,voice:body.voice||""});
  if(!q.success||!q.price_toman)throw new Error(q.error||"قیمت نهایی این درخواست مشخص نیست.");
  const confirmed=window.confirm("هزینه نهایی این درخواست: "+money(q.price_toman)+"\nبا تأیید، مبلغ از کیف پول رزرو می‌شود. ادامه می‌دهی؟");
  if(!confirmed){if(body.input_audio_path)await callApi(session,"",{action:"zharf_audio_delete_upload",input_audio_path:body.input_audio_path}).catch(()=>{});setStatus("درخواست لغو شد؛ اعتباری کسر نشد.");return;}
  setProgress(3,true);setStatus("در حال ارسال به ژرف؛ مبلغ "+money(q.price_toman)+" رزرو می‌شود…");
  const result=await callApi(session,"",body);
  if(!result.success)throw new Error(result.error||"ارسال درخواست ناموفق بود.");
  if(result.job?.status==="completed"){setProgress(100,true);showOutput(result.job);setStatus("خروجی آماده و ذخیره شد. هزینه نهایی: "+money(result.job.final_cost_toman||q.price_toman));await loadWallet?.(session);await refreshHistory();return;}
  if(result.job?.status==="billing_review"&&result.job?.transcript){showOutput({id:result.job.id,transcript:result.job.transcript});setStatus("متن آماده است؛ تسویه هزینه در حال بررسی است و رزرو اعتبار حفظ شده.");await refreshHistory();return;}
  if(result.job?.id){setStatus("درخواست ثبت شد؛ در حال پیگیری وضعیت تولید…");await poll(result.job.id,session);return;}
  throw new Error("پاسخ ژرف قابل‌تشخیص نیست.");
 }catch(e){setProgress(0,false);setStatus(e?.message||"تولید صدا ناموفق بود.");await refreshHistory();try{const session=await currentSession();await loadWallet?.(session);}catch{}}
 finally{if(button)button.disabled=false;}
}
export function initSoundStudio({supabase:client,callArmexApi,loadWalletBalance}={}){
 const root=$("#sound-studio");if(!root)return;
 supabase=client;callApi=callArmexApi;loadWallet=loadWalletBalance;
 const status=$("#sound-studio-status"),refresh=$("#sound-studio-refresh"),generateButton=$("#sound-generate");
 document.querySelectorAll("[data-sound-tab]").forEach(b=>b.addEventListener("click",()=>switchTask(b.dataset.soundTab)));
 Object.values(tasks).forEach(c=>$(c.model)?.addEventListener("change",()=>{if(active==="tts")fillVoices();syncTaskControls(active);updatePrice();}));
 ["#sound-tts-text","#sound-music-prompt","#sound-effects-prompt","#sound-music-duration","#sound-effects-duration","#sound-stt-duration","#sound-tts-voice","#sound-tts-format","#sound-tts-language","#sound-tts-duration","#sound-tts-speed","#sound-tts-volume","#sound-music-volume","#sound-effects-volume","#sound-music-format","#sound-effects-format"].forEach(sel=>$(sel)?.addEventListener("input",()=>updatePrice()));
 $("#sound-tts-model")?.addEventListener("change",()=>{fillVoices();updatePrice()});
 $("#sound-stt-file")?.addEventListener("change",async()=>{const file=$("#sound-stt-file")?.files?.[0];sttDurationSeconds=0;if(!file){updatePrice();return;}try{sttDurationSeconds=await audioDuration(file);updatePrice();}catch(e){setStatus(e.message||"مدت فایل خوانده نشد.");}});
 $("#sound-generate")?.addEventListener("click",generate);
 $("#sound-save-draft")?.addEventListener("click",()=>{const content=active==="tts"?$("#sound-tts-text")?.value:active==="music"?$("#sound-music-prompt")?.value:active==="effects"?$("#sound-effects-prompt")?.value:"";const rows=getSaved();rows.unshift({task:active,title:"پروژهٔ "+tasks[active].title,transcript:String(content||""),savedAt:new Date().toISOString()});setStatus(saveSaved(rows)?"پروژه ذخیره شد.":"ذخیره‌سازی در دسترس نیست.");renderLibrary()});
 $("#sound-library-refresh")?.addEventListener("click",()=>void refreshHistory());
 const load=async()=>{if(refresh)refresh.disabled=true;if(status)status.textContent="در حال دریافت مدل‌های زنده…";try{const r=await fetch("/api/audio-catalog",{headers:{Accept:"application/json"},cache:"no-store"});const data=await r.json().catch(()=>({}));if(!r.ok||data.success!==true||!data.tasks)throw new Error(data.error||"کاتالوگ صوتی دریافت نشد.");catalogue=data;fillModels();renderPersianModels();if(status)status.textContent="مدل‌های آماده‌اند.";}catch(e){if(status)status.textContent=e.message||"دریافت مدل‌ها ناموفق بود.";}finally{if(refresh)refresh.disabled=false;}};
 refresh?.addEventListener("click",()=>void load());
 if(generateButton){generateButton.disabled=true;generateButton.textContent="شروع تولید";}
 supabase?.auth?.onAuthStateChange?.(()=>{void checkApiReady();void updatePrice();});
 switchTask("tts");renderLibrary();void refreshHistory();void load();void checkApiReady();
}
