import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const BASE="https://platform.zharf.ai/v1";
const BUCKET="lokal-zharf-audio";
const MARKUP=10_000;
const MAX_TEXT=10_000;
const MAX_UPLOAD=25*1024*1024;
type Row=Record<string,unknown>;
const obj=(v:unknown):Row|null=>v&&typeof v==="object"&&!Array.isArray(v)?v as Row:null;
const json=(data:Row,status=200,cors:HeadersInit={})=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...cors}});
const fail=(error:string,status:number,cors:HeadersInit)=>json({success:false,error},status,cors);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const safeId=(v:unknown)=>typeof v==="string"&&/^[A-Za-z0-9._:-]{1,160}$/.test(v)?v:"";
const ceil=(v:number)=>Math.ceil(v-1e-9);
const zharfToman=(v:unknown)=>{const n=Number(v);return Number.isFinite(n)&&n>=0?ceil(n*1000):null;};
const rows=(payload:unknown):Row[]=>{const root=obj(payload);const a=Array.isArray(payload)?payload:Array.isArray(root?.data)?root.data:Array.isArray(root?.models)?root.models:[];return a.map(obj).filter((x):x is Row=>!!x);};
const allowed=(value:unknown):string[]=>{if(Array.isArray(value))return value.map(x=>String(obj(x)?.value??obj(x)?.name??x));const r=obj(value);for(const k of ["enum","options","values","allowed_values"])if(Array.isArray(r?.[k]))return allowed(r[k]);return [];};
function volumeValue(param:unknown,slider:number):number|undefined{
 const p=obj(param)||{};
 const min=Number(p.min),max=Number(p.max);
 if(Number.isFinite(min)&&Number.isFinite(max)&&max>=min)return min+(max-min)*Math.max(0,Math.min(100,slider))/100;
 const values=allowed(param);if(values.length){const picked=values[Math.round((values.length-1)*Math.max(0,Math.min(100,slider))/100)];const n=Number(picked);return Number.isFinite(n)?n:undefined;}
 return undefined;
}
const taskFor=(r:Row):string[]=>{const id=String(r.id||"").toLowerCase(),name=String(r.name||"").toLowerCase(),desc=String(r.description||"").toLowerCase(),ops=allowed(r.operations).join(" ").toLowerCase(),txt=[id,name,desc,ops].join(" ");const out=allowed(r.output_modalities||r.output).join(" ").toLowerCase(),input=allowed(r.input_modalities||r.input).join(" ").toLowerCase();const t:string[]=[];if(/text.?to.?speech|speech.?synthesis|\btts\b/.test(txt))t.push("tts");if(/speech.?to.?text|transcri|\basr\b|whisper/.test(txt))t.push("stt");if(/music/.test(txt))t.push("music");if(/sound.?effect|text.?to.?audio|audio.?generation/.test(txt))t.push("effects");if(!t.length&&input.includes("text")&&out.includes("audio"))t.push("effects");if(!t.length&&input.includes("audio")&&out.includes("text"))t.push("stt");return [...new Set(t)];};
async function catalog(){const res=await fetch(BASE+"/models",{headers:{Accept:"application/json"},signal:AbortSignal.timeout(12000)});if(!res.ok)throw new Error("CATALOG_UNAVAILABLE");const payload=await res.json();return {root:obj(payload),models:rows(payload)};}
function pricingFor(task:string,model:Row,input:Row):{providerToman:number;unit:string}|null{
 const p=obj(model.pricing)||{},duration=Number(input.duration_seconds||0),chars=typeof input.text==="string"?input.text.length:0;
 const priceNumber=(value:unknown)=>{const r=obj(value);const n=Number(r?.amount??r?.value??r?.price??r?.rate??value);return Number.isFinite(n)&&n>=0?n:null;};
 const direct=(keys:string[])=>{for(const k of keys){const n=priceNumber(p[k]);if(n!==null)return n;}return null;};
 if(task==="tts"&&priced.unit!=="per_second"){
  let raw=direct(["per_1000_characters","per_1k_characters","per_1k_chars","per_thousand_characters"]);
  if(raw===null){const unit=String(p.media_unit||p.billing_unit||p.unit||"").toLowerCase();const per=direct(["per_unit","unit_price","rate"]);if(per!==null&&(/char|character/.test(unit)))raw=per*(/1k|1000|thousand/.test(unit)?1:1000);}
  if(raw!==null&&chars){const price=zharfToman(raw*chars/1000);return price===null?null:{providerToman:price,unit:"per_1000_characters"};}
  const unit=String(p.media_unit||p.billing_unit||p.unit||"").toLowerCase(),perSecond=direct(["per_second","per_audio_second"])??(/second|sec/.test(unit)?direct(["per_unit","unit_price","rate"]):null);
  if(perSecond!==null&&duration>0&&duration<=600){const price=zharfToman(perSecond*duration);return price===null?null:{providerToman:price,unit:"per_second"};}
  return null;
 }
  if(task==="stt"){
   const path=String(body.input_audio_path),{data:file,error:fileError}=await db.storage.from(BUCKET).download(path);
   if(fileError||!file){await failJob(db,localId,"audio_upload_missing").catch(()=>null);await deleteInput(db,userId,path);return fail("فایل صوتی بارگذاری‌شده پیدا نشد؛ اعتبار رزروشده آزاد شد.",404,cors);}
   const inputMime=(file.type||String(body.mime_type||"")).split(";")[0].toLowerCase();
   if(file.size<=0||file.size>MAX_UPLOAD||!inputMime.startsWith("audio/")||mimeExt(inputMime)==="bin"){await failJob(db,localId,"invalid_audio_upload");await deleteInput(db,userId,path);return fail("فایل صوتی نامعتبر است یا از سقف ۲۵ مگابایت بیشتر است؛ اعتبار آزاد شد.",413,cors);}
   const inputBytes=new Uint8Array(await file.arrayBuffer());if(!hasAudioSignature(inputBytes,inputMime)){await failJob(db,localId,"audio_signature_invalid");await deleteInput(db,userId,path);return fail("ساختار فایل صوتی معتبر نیست؛ اعتبار آزاد شد.",415,cors);}
   const verifiedFile=new Blob([inputBytes],{type:inputMime});
   const form=new FormData();form.append("model",model);form.append("file",verifiedFile,"input."+mimeExt(inputMime));if(params.language)form.append("language",String(params.language));
   const response=await provider(apiKey,"/audio/transcriptions",{method:"POST",headers:{"Idempotency-Key":localId},body:form});
   if(!response.ok){if(response.status>=400&&response.status<500&&![408,409,429].includes(response.status)){await failJob(db,localId,"provider_rejected_"+response.status);await deleteInput(db,userId,path);return fail("ژرف فایل صوتی را نپذیرفت؛ اعتبار آزاد شد.",502,cors);}await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submission_unknown",p_error_code:"provider_http_"+response.status});return json({success:false,error_code:"provider_submission_unknown",job:{id:localId,status:"submission_unknown"},error:"پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شد."},503,cors);}
   const payload=await response.json().catch(()=>null),transcript=typeof obj(payload)?.text==="string"?String(obj(payload)?.text):typeof obj(payload)?.transcript==="string"?String(obj(payload)?.transcript):"";
   if(!transcript){await db.from("armex_zharf_audio_jobs").update({status:"billing_review",error_code:"provider_transcript_unreadable",updated_at:new Date().toISOString()}).eq("id",localId).eq("user_id",userId).in("status",["submitting","submission_unknown"]);return json({success:false,error_code:"provider_transcript_unreadable",job:{id:localId,status:"billing_review"},error:"ژرف پاسخ داد اما متن قابل‌خواندن نبود؛ رزرو اعتبار برای بررسی حفظ شده است."},202,cors);}
   const usage=obj(obj(payload)?.usage)||{},actualSeconds=Number(usage.duration_seconds??usage.audio_seconds??0);
   const actualPrice=Number.isFinite(actualSeconds)&&actualSeconds>0?pricingFor(task,found.model,{duration_seconds:actualSeconds}):null;
   if(!actualPrice){await db.from("armex_zharf_audio_jobs").update({status:"billing_review",transcript_text:transcript,error_code:"provider_usage_unverified",updated_at:new Date().toISOString()}).eq("id",localId).eq("user_id",userId).in("status",["submitting","submission_unknown"]);return json({success:true,error_code:"provider_usage_unverified",job:{id:localId,status:"billing_review",transcript},transcript,error:"متن آماده است اما مدت واقعی مصرف از پاسخ ژرف تأیید نشد؛ نتیجه ذخیره شد و رزرو برای بررسی حفظ شده است."},202,cors);}
   const settled=await settle(db,localId,actualPrice.providerToman,null,null,transcript);await deleteInput(db,userId,path);
   return json({success:true,job:{id:localId,status:"completed",transcript,final_cost_toman:settled.final_cost_toman}},200,cors);
  }
  const asyncTts=task==="tts"&&priced.unit==="per_second";
  const payload=asyncTts?{model,text,prompt:text,duration_seconds:duration,...(voice?{voice}:{}),...(normalizedVolume!==undefined?{volume:normalizedVolume}:{})}:{model,prompt:text,duration_seconds:duration,...(normalizedVolume!==undefined?{volume:normalizedVolume}:{}),...(typeof body.response_format==="string"&&body.response_format?{format:body.response_format}:{}),...(task==="music"?{instrumental:body.instrumental===true,...(typeof body.lyrics==="string"?{lyrics:body.lyrics.slice(0,5000)}:{})}:{})};
  const response=await provider(apiKey,"/music/generations",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":localId},body:JSON.stringify(payload)});
  const result=await response.json().catch(()=>null),providerId=safeId(obj(result)?.id??obj(obj(result)?.data)?.id);
  if(!response.ok){if(providerId&&[408,409,429].includes(response.status)||providerId&&response.status>=500){const {data:attached,error:attachError}=await db.rpc("armex_attach_zharf_audio_provider_id",{p_job_id:localId,p_provider_job_id:providerId});if(!attachError&&attached===true)return json({success:true,job:{id:localId,status:"processing"},reserved_toman:finalPrice,provider_job_id:providerId},202,cors);}
   if(response.status>=400&&response.status<500&&![408,409,429].includes(response.status)){await failJob(db,localId,"provider_rejected_"+response.status);return fail("ژرف درخواست تولید را نپذیرفت؛ اعتبار آزاد شد.",502,cors);}await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submission_unknown",p_error_code:"provider_http_"+response.status});return json({success:false,error_code:"provider_submission_unknown",job:{id:localId,status:"submission_unknown"},error:"پاسخ ثبت درخواست نامشخص است؛ رزرو حفظ شد."},503,cors);}
  if(!providerId){await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submission_unknown",p_error_code:"provider_id_missing"});return json({success:false,error_code:"provider_response_unverified",job:{id:localId,status:"submission_unknown"},error:"ژرف شناسهٔ پیگیری برنگرداند؛ رزرو حفظ شد."},503,cors);}
  const {data:attached,error:attachError}=await db.rpc("armex_attach_zharf_audio_provider_id",{p_job_id:localId,p_provider_job_id:providerId});
  if(attachError||attached!==true){await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submission_unknown",p_error_code:"provider_id_persist_failed"});return json({success:false,error_code:"provider_id_persist_failed",job:{id:localId,status:"submission_unknown"},error:"شناسهٔ ژرف ذخیره نشد؛ رزرو حفظ شد."},503,cors);}
  return json({success:true,job:{id:localId,status:String(obj(result)?.status||"queued")},reserved_toman:finalPrice,provider_job_id:providerId},202,cors);
 }catch(error){console.error("Zharf audio create failed",{jobId:localId,code:error instanceof Error?error.message:"unknown"});await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submission_unknown",p_error_code:"submission_transport_unknown"});return json({success:false,error_code:"submission_transport_unknown",job:{id:localId,status:"submission_unknown"},error:"پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شد و درخواست را دوباره نفرست."},503,cors);}
}
async function status(db:SupabaseClient,userId:string,jobId:string,apiKey:string,cors:HeadersInit){
 if(!uuid(jobId))return fail("شناسهٔ درخواست معتبر نیست.",400,cors);
 const {data:job,error}=await db.from("armex_zharf_audio_jobs").select("*").eq("id",jobId).eq("user_id",userId).maybeSingle();
 if(error||!job)return fail("درخواست صوتی پیدا نشد.",404,cors);
 if(job.status==="completed"){
  return json({success:true,job:{id:job.id,status:job.status,task:job.task,model:job.model,transcript:job.transcript_text,audio_url:job.output_storage_path?await sign(db,String(job.output_storage_path)):null,mime_type:job.output_mime_type,final_cost_toman:job.final_cost_toman,created_at:job.created_at}},200,cors);
 }
 if(["failed","canceled","billing_review","submission_unknown"].includes(job.status)||!job.provider_job_id)return json({success:true,job:{id:job.id,status:job.status,error_code:job.error_code,transcript:job.transcript_text}},200,cors);
 try{
  const response=await provider(apiKey,"/music/generations/"+encodeURIComponent(String(job.provider_job_id)),{method:"GET",signal:AbortSignal.timeout(20000)});
  const payload=await response.json().catch(()=>null);if(!response.ok)return fail("وضعیت پردازش ژرف دریافت نشد.",502,cors);
  const root=obj(payload),data=obj(root?.data)||root,statusValue=String(data?.status||data?.state||data?.job_status||"").toLowerCase();
  if(["failed","error","expired","canceled","cancelled"].includes(statusValue)){await failJob(db,String(job.id),"provider_"+statusValue);return json({success:true,job:{id:job.id,status:"failed",refunded:true}},200,cors);}
  if(["succeeded","completed","ready","success","done","finished"].includes(statusValue)){
   const usage=obj(data?.usage)||{},costZharf=Number(usage.cost_zharf??usage.total_cost_zharf??data?.cost_zharf??data?.total_cost_zharf);
   const results=Array.isArray(data?.results)?data.results:Array.isArray(data?.artifacts)?data.artifacts:Array.isArray(data?.outputs)?data.outputs:[];
   const first=obj(results[0])||obj(data?.output)||obj(data?.result),rawUrl=(typeof results[0]==="string"?results[0]:null)??first?.url??first?.audio_url??first?.file_url??data?.audio_url??data?.url;
   if(typeof rawUrl!=="string")return json({success:true,job:{id:job.id,status:"processing",progress_percent:null}},202,cors);
   const url=new URL(rawUrl,BASE+"/");
   if(url.origin!=="https://platform.zharf.ai"||!url.pathname.startsWith("/v1/"))throw new Error("PROVIDER_AUDIO_URL_INVALID");
   const file=await fetch(url.toString(),{method:"GET",headers:{Authorization:"Bearer "+apiKey,Accept:"audio/*"},signal:AbortSignal.timeout(60000)});
   if(!file.ok)throw new Error("PROVIDER_AUDIO_DOWNLOAD_FAILED");
   const responseMime=(file.headers.get("content-type")||"").split(";")[0].toLowerCase(),mime=responseMime.startsWith("audio/")?responseMime:String(first?.content_type||"audio/mpeg").split(";")[0].toLowerCase();
   const bytes=new Uint8Array(await file.arrayBuffer()),path=await uploadOutput(db,userId,String(job.id),bytes,mime);
   const providerToman=Number.isFinite(costZharf)&&costZharf>=0?zharfToman(costZharf):Number(job.reserved_toman)-MARKUP;
   const settled=await settle(db,String(job.id),providerToman,path,mime,null);
   return json({success:true,job:{id:job.id,status:"completed",audio_url:await sign(db,path),mime_type:mime,final_cost_toman:settled.final_cost_toman}},200,cors);
  }
  const rawProgress=Number(data?.progress_percent??data?.progress);const progressPercent=Number.isFinite(rawProgress)?Math.max(0,Math.min(100,rawProgress<=1?rawProgress*100:rawProgress)):null;
  return json({success:true,job:{id:job.id,status:statusValue||"processing",progress_percent:progressPercent}},202,cors);
 }catch(e){console.error("Zharf audio status failed",{jobId,code:e instanceof Error?e.message:"unknown"});return fail("پیگیری یا ذخیرهٔ خروجی صوتی ناموفق بود؛ رزرو اعتبار حفظ شده است.",503,cors);}
}
export async function handleZharfAudioApi(db:SupabaseClient,userId:string,action:string,body:Row|null,jobId:string,cors:HeadersInit){
 if(action==="zharf_audio_health"){
  if(!Deno.env.get("ZHARF_API_KEY")?.trim())return json({success:true,audio_enabled:false,code:"provider_key_missing"},200,cors);
  const {error:tableError}=await db.from("armex_zharf_audio_jobs").select("id").limit(1);
  if(tableError)return json({success:true,audio_enabled:false,code:"audio_schema_missing"},200,cors);
  const {data:bucket,error:bucketError}=await db.storage.getBucket(BUCKET);
  if(bucketError||!bucket)return json({success:true,audio_enabled:false,code:"audio_storage_missing"},200,cors);
  return json({success:true,audio_enabled:true,provider:"zharf",markup_toman:MARKUP},200,cors);
 }
 if(action==="zharf_audio_quote")return body?await quote(String(body.task||""),body,cors):fail("مشخصات تعرفه معتبر نیست.",400,cors);
 if(action==="zharf_audio_upload")return await createUpload(db,userId,body,cors);
 if(action==="zharf_audio_delete_upload"){await deleteInput(db,userId,body?.input_audio_path);return json({success:true},200,cors);}
 if(action==="zharf_audio_history"){
  const {data,error}=await db.from("armex_zharf_audio_jobs").select("id,task,model,status,transcript_text,output_storage_path,output_mime_type,final_cost_toman,error_code,created_at").eq("user_id",userId).order("created_at",{ascending:false}).limit(40);
  if(error)return fail("کتابخانهٔ صدا در دسترس نیست.",503,cors);
  const jobs=await Promise.all((data||[]).map(async (j:Row)=>({id:j.id,task:j.task,model:j.model,status:j.status,transcript:j.transcript_text,audio_url:j.output_storage_path?await sign(db,String(j.output_storage_path)).catch(()=>null):null,mime_type:j.output_mime_type,final_cost_toman:j.final_cost_toman,error_code:j.error_code,created_at:j.created_at})));
  return json({success:true,jobs},200,cors);
 }
 if(action==="zharf_audio_status"){
  const key=Deno.env.get("ZHARF_API_KEY")?.trim();if(!key)return fail("کلید امن ژرف در سرور تنظیم نشده است.",503,cors);
  return await status(db,userId,jobId,key,cors);
 }
 if(action==="create_zharf_audio")return body?await create(db,userId,body,cors):fail("درخواست تولید صدا معتبر نیست.",400,cors);
 return fail("عملیات صوتی پشتیبانی نمی‌شود.",400,cors);
}
