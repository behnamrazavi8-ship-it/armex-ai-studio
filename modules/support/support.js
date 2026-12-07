// Dedicated customer-support assistant for LOKAL AI.
// This module is intentionally separate from Smart Chat and does not access wallet data.
export function initLokalSupport({ supabase, callArmexApi }) {
 const form=document.getElementById("lokal-support-form");
 const input=document.getElementById("lokal-support-input");
 const messages=document.getElementById("lokal-support-messages");
 const status=document.getElementById("lokal-support-status");
 const send=document.getElementById("lokal-support-send");
 if(!form||!input||!messages||!send)return;

 const history=[];
 let busy=false;
 const addMessage=(role,text,kind="")=>{
  const node=document.createElement("div");
  node.className="lokal-support-message "+role+(kind?" "+kind:"");
  node.textContent=text;
  messages.append(node);
  messages.scrollTop=messages.scrollHeight;
  return node;
 };
 const setStatus=text=>{if(status)status.textContent=text||""};

 form.addEventListener("submit",async event=>{
  event.preventDefault();
  const message=input.value.trim();
  if(!message||busy)return;
  const {data:{session}}=await supabase.auth.getSession();
  if(!session){setStatus("برای استفاده از پشتیبانی، ابتدا وارد حساب LOKAL AI شو.");return;}

  busy=true;
  send.disabled=true;
  input.disabled=true;
  addMessage("user",message);
  input.value="";
  setStatus("دستیار پشتیبانی در حال بررسی پیام توست…");
  const pending=addMessage("assistant","در حال نوشتن پاسخ…");
  try{
   const result=await callArmexApi(session,"",{action:"support_chat",message,history:history.slice(-8)});
   if(result.success!==true||typeof result.answer!=="string"||!result.answer.trim())throw new Error(result.error||"پاسخ پشتیبانی دریافت نشد.");
   pending.textContent=result.answer.trim();
   history.push({role:"user",content:message},{role:"assistant",content:result.answer.trim()});
   if(history.length>16)history.splice(0,history.length-16);
   setStatus("پاسخ از دستیار پشتیبانی LOKAL AI");
  }catch(error){
   pending.remove();
   addMessage("assistant",error?.message||"در حال حاضر پاسخ‌گویی ممکن نیست. لطفاً کمی بعد دوباره تلاش کن یا به support@lokal-ai.net ایمیل بزن.","error");
   setStatus("ارسال پیام ناموفق بود.");
  }finally{
   busy=false;
   send.disabled=false;
   input.disabled=false;
   input.focus();
  }
 });
}
