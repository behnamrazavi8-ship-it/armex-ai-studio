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
 if(task==="tts"){
  let raw=direct(["per_1000_characters","per_1k_characters","per_1k_chars","per_thousand_characters"]);
  if(raw===null){const unit=String(p.media_unit||p.billing_unit||p.unit||"").toLowerCase();const per=direct(["per_unit","unit_price","rate"]);if(per!==null&&(/char|character/.test(unit)))raw=per*(/1k|1000|thousand/.test(unit)?1:1000);}
  if(raw===null||!chars)return null;
  const unit=direct(["per_1000_characters","per_1k_characters","per_1k_chars","per_thousand_characters"])!==null?"per_1000_characters":"per_1000_characters";
  const price=zharfToman(raw*chars/1000);return price===null?null:{providerToman:price,unit};
 }
 if(task==="stt"){
  const raw=direct(["per_minute","per_audio_minute","per_minute_zharf"])??(String(p.media_unit||p.unit||"").toLowerCase().includes("minute")?direct(["per_unit","rate"]):null);
  if(raw===null||!Number.isFinite(duration)||duration<=0||duration>3600)return null;
  const price=zharfToman(raw*duration/60);return price===null?null:{providerToman:price,unit:"per_minute"};
 }
 const byDuration=obj(p.media_price_by_duration);
 if(byDuration&&duration>0){const raw=byDuration[String(duration)]??byDuration[duration+"s"];if(raw!==undefined){const amount=priceNumber(raw);const price=amount===null?null:zharfToman(amount);return price===null?null:{providerToman:price,unit:"per_generation"};}}
 const raw=direct(["per_second","per_audio_second","per_unit","unit_price","rate","per_track","per_job","per_generation"]);
 if(raw===null)return null;
 const unit=String(p.media_unit||p.billing_unit||p.unit||"").toLowerCase();
 let amount=raw,basis="per_generation";
 if(/second|sec/.test(unit)){if(duration<=0||duration>600)return null;amount=raw*duration;basis="per_second";}
 else if(/minute|min/.test(unit)){if(duration<=0||duration>600)return null;amount=raw*duration/60;basis="per_second";}
 else if(/track|piece|job|generation|request/.test(unit)||direct(["per_track","per_job","per_generation"])!==null)basis="per_generation";
 else return null;
 const price=zharfToman(amount);return price===null?null:{providerToman:price,unit:basis};
}
async function liveModel(task:string,id:string){const c=await catalog();const model=c.models.find(r=>String(r.id||"")===id&&taskFor(r).includes(task));return model?{model,catalog:c}:null;}
async function sign(db:SupabaseClient,path:string){const {data,error}=await db.storage.from(BUCKET).createSignedUrl(path,3600);if(error||!data?.signedUrl)throw new Error("AUDIO_SIGNING_FAILED");return data.signedUrl;}
const validAudioPath=(userId:string,path:unknown)=>typeof path==="string"&&new RegExp("^"+userId+"/input/[0-9a-f-]{36}\\.(?:mp3|wav|m4a|ogg|opus|flac|webm|aac)$","i").test(path);
const mimeExt=(mime:string)=>({"audio/mpeg":"mp3","audio/mp3":"mp3","audio/wav":"wav","audio/x-wav":"wav","audio/flac":"flac","audio/ogg":"ogg","audio/opus":"opus","audio/aac":"aac","audio/mp4":"m4a","audio/webm":"webm"} as Record<string,string>)[mime]||"bin";
function hasAudioSignature(bytes:Uint8Array,mime:string){if(mime==="audio/wav"||mime==="audio/x-wav")return bytes.length>12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WAVE";if(mime==="audio/mpeg"||mime==="audio/mp3")return bytes.length>3&&(String.fromCharCode(...bytes.slice(0,3))==="ID3"||(bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0));if(mime==="audio/ogg"||mime==="audio/opus")return String.fromCharCode(...bytes.slice(0,4))==="OggS";if(mime==="audio/flac")return String.fromCharCode(...bytes.slice(0,4))==="fLaC";if(mime==="audio/mp4")return bytes.length>12&&String.fromCharCode(...bytes.slice(4,8))==="ftyp";if(mime==="audio/webm")return bytes.length>4&&bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3;if(mime==="audio/aac")return bytes.length>2&&bytes[0]===0xff&&(bytes[1]&0xf6)===0xf0;return false;}
async function provider(apiKey:string,path:string,init:RequestInit={}){return fetch(BASE+path,{...init,headers:{Authorization:"Bearer "+apiKey,Accept:"application/json",...(init.headers||{})},signal:init.signal||AbortSignal.timeout(60000)});}
async function quote(task:string,body:Row,cors:HeadersInit){
 const modelId=typeof body.model==="string"?body.model:"";if(!modelId)return fail("مدل صوتی معتبر انتخاب نشده است.",400,cors);
 const input={text:typeof body.text==="string"?body.text:"",duration_seconds:Number(body.duration_seconds||0)};
 if(task==="tts"&&(!input.text.trim()||input.text.length>MAX_TEXT))return fail("متن باید بین ۱ تا ۱۰٬۰۰۰ نویسه باشد.",400,cors);
 if(task==="stt"&&(!Number.isFinite(input.duration_seconds)||input.duration_seconds<=0||input.duration_seconds>3600))return fail("مدت فایل صوتی معتبر نیست.",400,cors);
 if((task==="music"||task==="effects")&&(!Number.isFinite(input.duration_seconds)||input.duration_seconds<1||input.duration_seconds>600))return fail("مدت خروجی باید بین ۱ تا ۶۰۰ ثانیه باشد.",400,cors);
 try{
  const found=await liveModel(task,modelId);if(!found)return fail("مدل برای این قابلیت در کاتالوگ زنده موجود نیست.",404,cors);
  const priced=pricingFor(task,found.model,input);if(!priced)return fail("قیمت این ترکیب در کاتالوگ مشخص نیست؛ درخواست پولی ارسال نشد.",503,cors);
  const params=obj(found.model.params)||{};
  const voice=typeof body.voice==="string"?body.voice:"";
  const voices=allowed(params.voice||params.voices||found.model.voices);
  if(task==="tts"&&voice&&voices.length&&!voices.includes(voice))return fail("صدای انتخاب‌شده برای این مدل معتبر نیست.",400,cors);
  const durationValues=allowed(params.duration_seconds||params.duration);
  if((task==="music"||task==="effects")&&durationValues.length&&!durationValues.includes(String(input.duration_seconds)))return fail("مدت انتخاب‌شده برای این مدل پشتیبانی نمی‌شود.",400,cors);
  return json({success:true,task,model:modelId,provider_cost_toman:priced.providerToman,markup_toman:MARKUP,price_toman:priced.providerToman+MARKUP,pricing_unit:priced.unit,model_params:params},200,cors);
 }catch(e){return fail("کاتالوگ زندهٔ ژرف در دسترس نیست؛ قیمت حدسی اعلام نمی‌شود.",503,cors);}
}
async function createUpload(db:SupabaseClient,userId:string,body:Row|null,cors:HeadersInit){
 const size=Number(body?.size_bytes),mime=String(body?.mime_type||"").toLowerCase(),ext=mimeExt(mime);
 if(!Number.isSafeInteger(size)||size<=0||size>MAX_UPLOAD||ext==="bin")return fail("فایل باید صوتی و حداکثر ۲۵ مگابایت باشد.",400,cors);
 const path=userId+"/input/"+crypto.randomUUID()+"."+ext;
 const {data,error}=await db.storage.from(BUCKET).createSignedUploadUrl(path);
 if(error||!data?.token)return fail("مجوز آپلود امن فایل صوتی صادر نشد.",503,cors);
 return json({success:true,bucket:BUCKET,path,token:data.token,max_size_bytes:MAX_UPLOAD},200,cors);
}
async function deleteInput(db:SupabaseClient,userId:string,path:unknown){if(!validAudioPath(userId,path))return;await db.storage.from(BUCKET).remove([path]);}
async function reserve(db:SupabaseClient,userId:string,requestId:string,task:string,model:string,text:string|null,params:Row,price:number){
 const result=await db.rpc("armex_reserve_zharf_audio_job",{p_user_id:userId,p_request_id:requestId,p_task:task,p_model:model,p_input_text:text,p_parameters:params,p_reserved_toman:price});
 if(result.error||!result.data?.success){const code=result.data?.code;if(code==="insufficient_credits")throw new Error("موجودی کیف پول کافی نیست.");if(code==="submission_reconciliation_required")throw new Error("یک درخواست صوتی قبلی هنوز از ژرف تعیین‌تکلیف نشده است؛ برای جلوگیری از کسر دوباره، درخواست جدید موقتاً متوقف شد.");throw new Error("رزرو امن اعتبار انجام نشد؛ هیچ درخواست پولی ارسال نشد.");}
 return result.data;
}
async function failJob(db:SupabaseClient,id:string,code:string){const {data,error}=await db.rpc("armex_fail_zharf_audio_job",{p_job_id:id,p_terminal_status:"failed",p_error_code:code});if(error||data!==true)throw new Error("AUDIO_REFUND_UNCONFIRMED");}
async function settle(db:SupabaseClient,id:string,costToman:number,path:string|null,mime:string|null,transcript:string|null){
 const result=await db.rpc("armex_settle_zharf_audio_job",{p_job_id:id,p_provider_cost_zharf:costToman/1000,p_storage_path:path,p_mime_type:mime,p_transcript_text:transcript});
 if(result.error||!result.data?.success)throw new Error(result.data?.code==="billing_review"?"AUDIO_BILLING_REVIEW":"AUDIO_SETTLEMENT_FAILED");
 return result.data;
}
async function uploadOutput(db:SupabaseClient,userId:string,jobId:string,bytes:Uint8Array,mime:string){
 if(!mime.startsWith("audio/")||bytes.length===0||bytes.length>MAX_UPLOAD||!hasAudioSignature(bytes,mime))throw new Error("PROVIDER_AUDIO_INVALID");
 const ext=mimeExt(mime),path=userId+"/output/"+jobId+"."+ext;
 const {error}=await db.storage.from(BUCKET).upload(path,new Blob([bytes],{type:mime}),{contentType:mime,upsert:false});
 if(error&&!String(error.message||"").toLowerCase().includes("already exists"))throw new Error("AUDIO_STORAGE_FAILED");
 return path;
}
async function create(db:SupabaseClient,userId:string,body:Row,cors:HeadersInit){
 const task=String(body.task||""),model=String(body.model||""),requestId=uuid(body.request_id)?body.request_id:"";
 if(!["tts","stt","music","effects"].includes(task)||!model||!requestId)return fail("مشخصات درخواست صوتی معتبر نیست.",400,cors);
 const text=typeof body.text==="string"?body.text.trim():"";
 const duration=Number(body.duration_seconds||0),voice=typeof body.voice==="string"?body.voice:"";
 const format=typeof body.response_format==="string"?body.response_format:"mp3";
 const speed=Number(body.speed??1),volume=Number(body.volume??100),params:Row={duration_seconds:duration,voice,response_format:format,speed,volume,language:typeof body.language==="string"?body.language:"",instrumental:body.instrumental===true};
 if(task==="tts"&&(!text||text.length>MAX_TEXT))return fail("متن برای تبدیل به گفتار معتبر نیست.",400,cors);
 if(task==="stt"&&!validAudioPath(userId,body.input_audio_path))return fail("ابتدا فایل صوتی را به‌صورت امن بارگذاری کن.",400,cors);
 if((task==="music"||task==="effects")&&(!text||text.length>3000||duration<1||duration>600))return fail("شرح و مدت تولید معتبر نیست.",400,cors);
 const found=await liveModel(task,model).catch(()=>null);if(!found)return fail("مدل در کاتالوگ زندهٔ ژرف موجود نیست.",404,cors);
 const modelParams=obj(found.model.params)||{};
 const voiceValues=allowed(modelParams.voice||modelParams.voices||found.model.voices);
 if(task==="tts"&&voice&&voiceValues.length&&!voiceValues.includes(voice))return fail("صدای انتخاب‌شده برای این مدل معتبر نیست.",400,cors);
 const languageValues=allowed(modelParams.language);if(task==="tts"&&params.language&&languageValues.length&&!languageValues.includes(String(params.language)))return fail("زبان انتخاب‌شده برای این مدل پشتیبانی نمی‌شود.",400,cors);
 const durationValues=allowed(modelParams.duration_seconds||modelParams.duration);
 if((task==="music"||task==="effects")&&durationValues.length&&!durationValues.includes(String(duration)))return fail("مدت انتخاب‌شده برای این مدل پشتیبانی نمی‌شود.",400,cors);
 const speedValues=allowed(modelParams.speed);if(task==="tts"&&modelParams.speed&&speedValues.length&&!speedValues.includes(String(speed)))return fail("سرعت انتخاب‌شده برای این مدل پشتیبانی نمی‌شود.",400,cors);
 const volumeParam=modelParams.volume;const normalizedVolume=volumeValue(volumeParam,volume);
 const formats=allowed(modelParams.response_format||modelParams.format||modelParams.output_format);if(formats.length&&!formats.includes(format))return fail("فرمت خروجی برای این مدل پشتیبانی نمی‌شود.",400,cors);
 const priced=pricingFor(task,found.model,{text,duration_seconds:duration});if(!priced)return fail("تعرفهٔ معتبر برای این درخواست دریافت نشد؛ هیچ مبلغی رزرو نشد.",503,cors);
 const finalPrice=priced.providerToman+MARKUP;
 let reserved:Row;try{reserved=await reserve(db,userId,requestId,task,model,task==="stt"?null:text,params,finalPrice);}catch(error){const message=error instanceof Error?error.message:"رزرو امن اعتبار انجام نشد.";return fail(message,message.includes("موجودی")?402:message.includes("قبلی")?409:503,cors);}
 const localId=String(reserved.job_id||"");
 if(reserved.duplicate)return json({success:true,duplicate:true,job:{id:localId,status:reserved.status},reserved_toman:reserved.reserved_toman},200,cors);
 const {data:marked,error:markError}=await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submitting",p_error_code:null});
 if(markError||marked!==true){await failJob(db,localId,"submission_start_not_confirmed").catch(()=>null);return fail("شروع درخواست صوتی تأیید نشد؛ رزرو اعتبار آزاد شد.",503,cors);}
 const apiKey=Deno.env.get("ZHARF_API_KEY")?.trim();if(!apiKey){await failJob(db,localId,"missing_provider_key").catch(()=>null);return fail("کلید امن ژرف در سرور تنظیم نشده است.",503,cors);}
 try{
  if(task==="tts"){
   const response=await provider(apiKey,"/audio/speech",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":localId},body:JSON.stringify({model,input:text,voice:voice||undefined,response_format:format,...(modelParams.speed?{speed}:{}),...(normalizedVolume!==undefined?{volume:normalizedVolume}:{}),...(params.language&&languageValues.includes(String(params.language))?{language:String(params.language)}:{})})});
   if(!response.ok){const payload=await response.text().catch(()=>"");if(response.status>=400&&response.status<500&&![408,409,429].includes(response.status)){await failJob(db,localId,"provider_rejected_"+response.status);return fail("ژرف درخواست گفتار را رد کرد؛ اعتبار آزاد شد.",502,cors);}await db.rpc("armex_mark_zharf_audio_submission",{p_job_id:localId,p_status:"submission_unknown",p_error_code:"provider_http_"+response.status});return json({success:false,error_code:"provider_submission_unknown",job:{id:localId,status:"submission_unknown"},error:"پاسخ قطعی از ژرف دریافت نشد؛ رزرو حفظ شد و درخواست را دوباره نفرست."},503,cors);}
   const responseMime=(response.headers.get("content-type")||"").split(";")[0].toLowerCase(),mime=responseMime.startsWith("audio/")?responseMime:format==="wav"?"audio/wav":"audio/mpeg";
   const bytes=new Uint8Array(await response.arrayBuffer());const path=await uploadOutput(db,userId,localId,bytes,mime);
   const settled=await settle(db,localId,priced.providerToman,path,mime,null);
   const signed=await sign(db,path);
   return json({success:true,job:{id:localId,status:"completed",audio_url:signed,mime_type:mime,final_cost_toman:settled.final_cost_toman},reserved_toman:finalPrice},200,cors);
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
  const payload={model,prompt:text,duration_seconds:duration,...(normalizedVolume!==undefined?{volume:normalizedVolume}:{}),...(typeof body.response_format==="string"&&body.response_format?{format:body.response_format}:{}),...(task==="music"?{instrumental:body.instrumental===true,...(typeof body.lyrics==="string"?{lyrics:body.lyrics.slice(0,5000)}:{})}:{})};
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
