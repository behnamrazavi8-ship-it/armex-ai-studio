const format=(value)=>Number(value).toLocaleString("fa-IR",{maximumFractionDigits:0});
const tasks=["tts","music","effects","stt"];
async function load(){
 const refresh=document.getElementById("refresh-audio-tariffs");
 const targets=[...document.querySelectorAll("[data-audio-summary]")];
 const validity=document.getElementById("audio-tariff-validity");
 if(refresh)refresh.disabled=true;
 targets.forEach(x=>x.textContent="…");
 try{
  const response=await fetch("/api/audio-catalog",{headers:{Accept:"application/json"},cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||result.success!==true||!result.tasks)throw new Error("تعرفه در دسترس نیست");
  const until=result.prices_valid_until?new Date(result.prices_valid_until):null;
  const expired=until&&!Number.isNaN(until.getTime())&&until.getTime()<=Date.now();
  if(validity)validity.textContent="قیمت‌ها از کاتالوگ زندهٔ ژرف دریافت شده‌اند؛ قیمت نهایی هر درخواست هنگام ثبت دوباره محاسبه می‌شود.";
  for(const task of tasks){
   const target=document.querySelector('[data-audio-summary="'+task+'"]');if(!target)continue;
   if(expired){target.textContent="تعرفه منقضی شده";continue;}
   const models=(result.tasks[task]||[]).flatMap(model=>(model.tariffs||[]).filter(t=>Number.isFinite(Number(t.provider_price_toman))).map(t=>({name:model.name,base:Number(t.provider_price_toman),unit:t.unit_label})));
   if(!models.length){target.textContent="تعرفهٔ معتبر موجود نیست";continue;}
   models.sort((a,b)=>a.base-b.base);
   const best=models[0],final=best.base+10000;
   target.textContent="از "+format(final)+" تومان · "+best.unit;
  }
 }catch{
  targets.forEach(x=>x.textContent="تعرفه در دسترس نیست");
  if(validity)validity.textContent="برای جلوگیری از اعلام قیمت نادرست، تعرفه تا دریافت پاسخ معتبر نمایش داده نمی‌شود.";
 }finally{if(refresh)refresh.disabled=false;}
}
document.getElementById("refresh-audio-tariffs")?.addEventListener("click",()=>void load());
void load();
