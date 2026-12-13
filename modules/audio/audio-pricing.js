const format=(value)=>Number(value).toLocaleString("fa-IR",{maximumFractionDigits:0});
const tasks=["tts","music","effects","stt"];
async function load(){
 const refresh=document.getElementById("refresh-audio-tariffs"), validity=document.getElementById("audio-tariff-validity");
 const targets=[...document.querySelectorAll("[data-audio-summary]")];
 if(refresh)refresh.disabled=true;
 targets.forEach(x=>x.textContent="…");
 try{
  const response=await fetch("/api/audio-catalog",{headers:{Accept:"application/json"},cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||result.success!==true||!result.tasks)throw new Error("تعرفه در دسترس نیست");
  const until=result.prices_valid_until?new Date(result.prices_valid_until):null;
  const expired=until&&!Number.isNaN(until.getTime())&&until.getTime()<=Date.now();
  for(const task of tasks){
   const target=document.querySelector('[data-audio-summary="'+task+'"]');if(!target)continue;
   if(expired){target.textContent="—";continue;}
   const models=(result.tasks[task]||[]).flatMap(model=>(model.tariffs||[]).filter(t=>Number.isFinite(Number(t.provider_price_toman))).map(t=>({name:model.name,base:Number(t.provider_price_toman),unit:t.unit_label})));
   if(!models.length){target.textContent="در انتظار تعرفه";continue;}
   models.sort((a,b)=>a.base-b.base);
   const best=models[0],final=best.base+10000;
   target.textContent="از "+format(final)+" تومان · "+best.unit;
  }
  if(validity)validity.textContent=expired?"تعرفه منقضی شده است.": "قیمت نهایی شامل ۱۰٬۰۰۰ تومان سود LOKAL برای هر درخواست است.";
 }catch{
  targets.forEach(x=>x.textContent="—");
  if(validity)validity.textContent="دریافت تعرفه ناموفق بود.";
 }finally{if(refresh)refresh.disabled=false;}
}
document.getElementById("refresh-audio-tariffs")?.addEventListener("click",()=>void load());
void load();
