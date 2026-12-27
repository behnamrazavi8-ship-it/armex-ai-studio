// Smart Chat UI module for the current LOKAL AI workspace.
// Media uploads use short-lived signed upload tokens issued by armex-api.
import { isImageEditRequest } from "./image-edit-intent.mjs";
// Keep intent routing isolated so Persian edit phrases stay covered by regression tests.

export function initSmartChat({ supabase, callArmexApi, loadWalletBalance, ensureSecureApi }) {
 const chatHistoryList=document.getElementById("chat-history-list");
 const chatTranscript=document.getElementById("chat-transcript");
 const chatInput=document.getElementById("chat-input");
 const chatSend=document.getElementById("chat-send");
 const chatModelSelect=document.getElementById("chat-model");
 const chatStatus=document.getElementById("chat-status");
 const chatTitle=document.getElementById("chat-title");
 const setChatTitle=(value)=>{if(chatTitle)chatTitle.textContent=value||""};
 const attachButton=document.getElementById("chat-attach");
 const attachmentInput=document.getElementById("chat-attachment-input");
 const attachmentPreview=document.getElementById("chat-attachment-preview");
 const historyDrawer=document.getElementById("chat-history-drawer");
 const historyToggle=document.getElementById("chat-history-toggle");
 const historyClose=document.getElementById("chat-history-close");
 const closeHistoryDrawer=()=>{
  if(historyDrawer)historyDrawer.hidden=true;
  historyToggle?.setAttribute("aria-expanded","false");
 };
 historyToggle?.addEventListener("click",()=>{
  if(!historyDrawer)return;
  historyDrawer.hidden=false;
  historyToggle.setAttribute("aria-expanded","true");
 });
 historyClose?.addEventListener("click",closeHistoryDrawer);
 historyDrawer?.addEventListener("click",event=>{
  if(event.target?.matches?.("[data-chat-history-close]"))closeHistoryDrawer();
 });
 const releaseChatViewport=()=>{
  document.body.classList.remove("lokal-chat-active","lokal-prompt-active");
  document.documentElement.classList.remove("lokal-chat-active");
  for(const property of ["--lokal-chat-vv-top","--lokal-chat-vv-height","--lokal-chat-keyboard-inset"])document.documentElement.style.removeProperty(property);
  for(const node of [document.documentElement,document.body]){node.style.removeProperty("overflow");node.style.removeProperty("overflow-y");node.style.removeProperty("position");node.style.removeProperty("top");node.style.removeProperty("height");node.style.removeProperty("touch-action");}
  closeHistoryDrawer();
 };
 window.addEventListener("lokal:show-public-home",releaseChatViewport);
 const scrollChatToBottom=()=>{
  if(!chatTranscript)return;
  requestAnimationFrame(()=>{
   chatTranscript.scrollTop=chatTranscript.scrollHeight;
   requestAnimationFrame(()=>{chatTranscript.scrollTop=chatTranscript.scrollHeight});
  });
 };
 const syncChatVisualViewport=()=>{
  if(!document.body.classList.contains("lokal-chat-active"))return;
  const root=document.documentElement;
  const viewport=window.visualViewport;
  const viewportTop=viewport?Math.max(0,Math.round(viewport.offsetTop)):0;
  const viewportHeight=viewport?Math.max(1,Math.round(viewport.height)):window.innerHeight;
  const keyboardInset=viewport?Math.max(0,Math.round(window.innerHeight-(viewport.height+viewport.offsetTop))):0;
  root.style.setProperty("--lokal-chat-vv-top",viewportTop+"px");
  root.style.setProperty("--lokal-chat-vv-height",viewportHeight+"px");
  root.style.setProperty("--lokal-chat-keyboard-inset",keyboardInset+"px");
 };
 window.visualViewport?.addEventListener("resize",()=>{syncChatVisualViewport();scrollChatToBottom()});
 window.visualViewport?.addEventListener("scroll",syncChatVisualViewport);
 window.addEventListener("resize",()=>{syncChatVisualViewport();scrollChatToBottom()});
 window.addEventListener("lokal:open-chat",()=>requestAnimationFrame(()=>{syncChatVisualViewport();scrollChatToBottom()}));
 chatInput?.addEventListener("focus",()=>requestAnimationFrame(syncChatVisualViewport));
 chatInput?.addEventListener("blur",()=>requestAnimationFrame(syncChatVisualViewport));
 let activeChatConversationId=null;
 let chatRequestBusy=false;
 let selectedImageFiles=[];
 let selectedImageUrls=[];
 let uploadedAttachments=[];
 let lastImageContext=[];

 const style=document.createElement("style");
 style.id="lokal-chat-attachment-styles";
 style.textContent=`
  .chat-workspace{display:grid;grid-template-columns:minmax(220px,.32fr) minmax(0,.68fr);gap:16px;min-height:620px}
  .chat-history-panel,.chat-conversation{min-width:0;padding:16px;border:1px solid var(--border,#263c49);border-radius:18px;background:var(--panel,#0b1218)}
  .chat-history-list{display:flex;flex-direction:column;gap:7px;margin-top:12px;max-height:520px;overflow:auto}
  .chat-history-item{width:100%;padding:11px;text-align:right;border:1px solid transparent;border-radius:10px;background:#101a21;color:inherit;cursor:pointer}
  .chat-history-item.active{border-color:#287d91;background:#10232a}
  .chat-conversation{display:flex;flex-direction:column;min-height:620px}
  .chat-conversation-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:6px;border-bottom:1px solid #20343e}
  .chat-transcript{flex:1;min-height:300px;max-height:560px;overflow:auto;padding:16px 4px}
  .chat-message{max-width:min(88%,680px);padding:12px 14px;margin:8px 0;border:1px solid #263b45;border-radius:14px;background:#101b22;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.9}
  .chat-message.user{align-self:flex-end;margin-left:auto;margin-right:0;background:#10242a;border-color:#28505b;text-align:right}
  .chat-message.assistant{align-self:flex-start;margin-left:0;margin-right:auto;text-align:right}
  .chat-empty-state{display:grid;gap:8px;place-content:center;min-height:260px;text-align:center;color:#9eb4bd}
  .chat-empty-state b{color:#e1f1f4}
  .chat-compose-box{border:1px solid #29434d;border-radius:12px;padding:7px 9px;background:#0c171d}
  .chat-compose-box textarea{display:block;width:100%;min-height:44px;max-height:76px;resize:none;border:0;outline:0;background:transparent;color:inherit;line-height:1.65;font-size:12px}
  .chat-live-status{min-height:16px;padding:3px;color:#9db5bc;font-size:10px}
  @media(max-width:760px){.chat-workspace{grid-template-columns:1fr;min-height:0}.chat-history-panel{order:2}.chat-conversation{min-height:560px}.chat-transcript{max-height:420px}.chat-history-list{max-height:180px}}
  .chat-compose-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .chat-compose-tools{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:5px}
  .chat-model-picker{display:flex;align-items:center;gap:6px;color:#91adb5;font-size:10px}
  .chat-model-picker select{max-width:190px;min-height:32px;padding:5px 8px;border:1px solid #31515c;border-radius:9px;background:#102029;color:#e3f2f4;font-size:10px}
  #chat-attach{min-height:32px;padding:7px 11px}
  #chat-attachment-preview{display:flex;align-items:center;gap:7px;margin-top:5px;padding:5px;border:1px solid #29404a;border-radius:10px;background:#0b151b}
  #chat-attachment-preview[hidden]{display:none}
  #chat-attachment-preview img{width:40px;height:40px;object-fit:cover;border-radius:7px}
  #chat-attachment-preview span{min-width:0;overflow-wrap:anywhere;font-size:10px;color:#c5d7dc}
  .chat-message-attachment{display:block;max-width:min(260px,100%);max-height:260px;object-fit:contain;border-radius:12px;margin-top:9px;border:1px solid #29404a}
  .chat-attachment-history{display:flex;gap:9px;flex-wrap:wrap;margin:12px 0;padding:10px;border:1px solid #233b44;border-radius:12px}
  .chat-attachment-history a{display:flex;align-items:center;gap:7px;color:#a8e7eb;font-size:10px;text-decoration:none;max-width:100%}
  .chat-attachment-history img{width:54px;height:54px;object-fit:cover;border-radius:8px}
  @media(max-width:560px){.chat-compose-actions{align-items:stretch}.chat-compose-actions .muted-copy{width:100%}.chat-compose-tools{width:100%}#chat-attach{flex:1}}
  .chat-workspace{display:flex;flex-direction:column;height:100%;min-height:0;flex:1 1 auto}
  .chat-conversation{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden}
  .chat-transcript{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch}
  .chat-compose-box{flex:0 0 auto}
  /* Keep the chat canvas anchored while Android/iOS keyboards appear. Only the transcript scrolls. */
  @media(max-width:760px){
   html.lokal-chat-active,body.lokal-chat-active{height:100%;overflow:hidden!important;overscroll-behavior:none}
   body.lokal-chat-active #page-chat{position:fixed!important;inset-inline:0!important;top:var(--lokal-chat-vv-top,0px)!important;bottom:auto!important;width:100vw!important;height:var(--lokal-chat-vv-height,100svh)!important;min-height:0!important;max-height:var(--lokal-chat-vv-height,100svh)!important;overflow:hidden!important;display:flex!important;flex-direction:column!important;padding-bottom:env(safe-area-inset-bottom,0px)}
   body.lokal-chat-active #page-chat>.welcome,body.lokal-chat-active #page-chat>.notice{display:none!important}
   body.lokal-chat-active #page-chat .chat-workspace{flex:1 1 auto;min-height:0;height:100%;overflow:hidden}
   body.lokal-chat-active #page-chat .chat-conversation{flex:1 1 auto;min-height:0;height:100%;overflow:hidden}
   body.lokal-chat-active #page-chat .chat-transcript{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto}
   body.lokal-chat-active #page-chat .chat-compose-box{flex:0 0 auto}
  }
  .chat-history-drawer{position:fixed;inset:0;z-index:70;display:flex;align-items:stretch;justify-content:flex-start}
  .chat-history-drawer[hidden]{display:none}
  .chat-history-backdrop{position:absolute;inset:0;background:#02070bd9}
  .chat-history-drawer .chat-history-panel{position:relative;z-index:1;width:min(380px,90vw);height:100%;margin:0;border-radius:0 18px 18px 0;overflow:auto}
  .chat-history-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
  .chat-selected-images{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
  .chat-selected-attachment{display:flex;align-items:center;gap:8px;max-width:100%;padding:6px;border:1px solid #29434d;border-radius:10px}
  .chat-selected-attachment img{width:40px;height:40px;object-fit:cover;border-radius:7px}

  /* LOKAL champagne glass treatment, shared with the existing pricing cards. */
  .chat-workspace{gap:14px}
  .chat-history-panel,.chat-conversation{
    position:relative;isolation:isolate;overflow:hidden;
    border:1px solid rgba(255,190,135,.25);
    background:radial-gradient(ellipse at 10% 0%,rgba(255,163,111,.20),transparent 54%),radial-gradient(ellipse at 100% 100%,rgba(77,184,216,.11),transparent 48%),linear-gradient(135deg,rgba(255,255,255,.075),rgba(8,13,19,.58) 58%);
    -webkit-backdrop-filter:blur(28px) saturate(155%);backdrop-filter:blur(28px) saturate(155%);
    box-shadow:inset 0 1px rgba(255,255,255,.12),0 18px 44px rgba(0,0,0,.24)
  }
  .chat-conversation-head{border-bottom-color:rgba(255,190,135,.22)}
  .chat-conversation-head #chat-title,.chat-history-panel h3{color:#f4d0b1}
  #chat-history-toggle{border-color:rgba(255,174,128,.34);background:rgba(255,163,111,.10);color:#ffd0ad;-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
  .chat-history-item{border-color:rgba(255,255,255,.07);background:rgba(9,17,24,.42);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
  .chat-history-item.active{border-color:rgba(255,190,135,.48);background:rgba(255,163,111,.12);color:#ffe0c5}
  .chat-message{border-color:rgba(255,190,135,.16);background:rgba(10,18,25,.52);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}
  .chat-message.user{border-color:rgba(255,163,111,.32);background:linear-gradient(125deg,rgba(255,163,111,.17),rgba(77,184,216,.08));}
  .chat-message.assistant{border-color:rgba(255,255,255,.10);background:rgba(10,18,25,.48)}
  .chat-message-actions{display:flex;align-items:center;gap:8px;margin-top:8px;padding-top:6px;border-top:1px solid rgba(255,255,255,.08)}
  .chat-message-action{display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:4px 8px;border:1px solid rgba(255,190,135,.22);border-radius:8px;background:rgba(255,255,255,.035);color:#c8d7dc;font:inherit;font-size:11px;cursor:pointer}
  .chat-message-action:active{background:rgba(255,163,111,.14)}
  .chat-message-action:disabled{opacity:.55;cursor:default}
  .chat-message-action .chat-action-icon{font-size:14px;line-height:1}
  .chat-message-action[data-speaking="true"]{border-color:rgba(77,184,216,.5);color:#a8e7eb;background:rgba(77,184,216,.10)}

  .chat-compose-box{border-color:rgba(255,190,135,.38);background:linear-gradient(125deg,rgba(255,163,111,.12),rgba(77,184,216,.07)),rgba(7,13,19,.56);-webkit-backdrop-filter:blur(28px) saturate(155%);backdrop-filter:blur(28px) saturate(155%);box-shadow:inset 0 1px rgba(255,255,255,.12),0 8px 26px rgba(0,0,0,.18)}
  .chat-compose-box:focus-within{border-color:rgba(255,190,135,.68);box-shadow:0 0 0 2px rgba(255,163,111,.10),inset 0 1px rgba(255,255,255,.14)}
  .chat-compose-box textarea{color:#f5eee7}
  .chat-compose-box textarea::placeholder{color:#b9a99e}
  #chat-attach{border-color:rgba(255,190,135,.35);background:rgba(255,163,111,.10);color:#ffd0ad}
  #chat-send{border:1px solid rgba(255,190,135,.48);background:linear-gradient(120deg,#f3bd91,#d99469);color:#21150f;box-shadow:0 7px 22px rgba(255,145,89,.16)}
  #chat-attachment-preview{border-color:rgba(255,190,135,.28);background:rgba(9,16,23,.54);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}
  .chat-attachment-history{border-color:rgba(255,190,135,.22);background:rgba(10,18,25,.34);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}
  .chat-history-drawer{background:rgba(7,12,18,.84);-webkit-backdrop-filter:blur(28px) saturate(155%);backdrop-filter:blur(28px) saturate(155%)}
  @media(max-width:760px){
   body.lokal-chat-active #page-chat{top:0!important;bottom:0!important;height:100dvh!important;min-height:0!important;max-height:100dvh!important;padding-bottom:0!important}
   body.lokal-chat-active #page-chat .chat-compose-box{position:fixed!important;left:10px!important;right:10px!important;bottom:calc(var(--lokal-chat-keyboard-inset,0px) + env(safe-area-inset-bottom,0px) + 8px)!important;z-index:30!important;width:auto!important;margin:0!important}
   body.lokal-chat-active #page-chat .chat-transcript{padding-bottom:150px!important}
  }

  #chat-attachment-preview.chat-selected-images{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;max-width:100%;max-height:54px;overscroll-behavior-x:contain}
  .chat-selected-attachment{flex:0 0 auto;padding:3px}
  .chat-compose-box{flex-shrink:0}
  .chat-compose-tools #chat-send{display:inline-flex;flex:0 0 auto;visibility:visible}
  .chat-selected-attachment span{font-size:11px;overflow-wrap:anywhere;flex:1}.chat-selected-attachment button{border:1px solid #69434a;background:#29151a;color:#ffc5cc;border-radius:8px;padding:7px 9px;font-size:10px;white-space:nowrap}
  /* Compact mobile-first composer; history stays accessible below the transcript. */
  .chat-compose-box textarea{min-height:38px;max-height:58px;font-size:13px;line-height:1.5;padding:2px 0}
  .chat-compose-box{padding:6px 8px;border-radius:14px}
  .chat-compose-actions{justify-content:flex-end;align-items:center}
  .chat-compose-tools{width:auto;margin-top:4px;gap:6px;flex-wrap:nowrap}
  #chat-attach,#chat-send,#chat-history-toggle{min-height:28px;padding:4px 9px;font-size:11px}
  #chat-attach{flex:0 1 auto}
  #chat-send{padding:4px 12px}
  #chat-history-toggle{border:1px solid rgba(255,190,135,.35);background:rgba(255,163,111,.10);color:#ffd0ad}
  #chat-attachment-preview{margin-top:4px;padding:3px;max-height:48px}
  #chat-attachment-preview img,.chat-selected-attachment img{width:34px;height:34px}
  .chat-conversation-head{display:none!important}
  @media(max-width:560px){
   .chat-compose-tools{width:auto}
   #chat-attach{flex:0 1 auto}
   .chat-compose-actions{align-items:center}
  }
  @media(max-width:760px){
   .chat-compose-box textarea{min-height:34px;max-height:44px;font-size:12px;line-height:1.4;padding:0}
   .chat-history-drawer .chat-history-panel{width:min(340px,88vw);border-radius:0 16px 16px 0}
  }
  /* Keep the model selector compact and the send button inside the composer on narrow screens. */
  .chat-compose-tools{min-width:0;max-width:100%}
  .chat-model-picker{min-width:0;max-width:100%}
  .chat-model-picker select{width:min(150px,34vw);max-width:150px;min-width:0}
  .chat-compose-tools>button{display:inline-flex;flex:0 0 auto;min-width:0;white-space:nowrap}
  #chat-send{display:inline-flex!important;visibility:visible!important;flex:0 0 auto}
  @media(max-width:560px){
   .chat-compose-actions{display:flex;width:100%;min-width:0;justify-content:space-between;align-items:center}
   .chat-compose-tools{display:flex;flex-flow:row nowrap;align-items:center;justify-content:space-between;gap:5px;width:100%;min-width:0;max-width:100%}
   .chat-compose-tools>.chat-model-picker{display:flex;flex:0 1 auto;align-items:center;gap:4px;width:auto;min-width:0;max-width:none;white-space:nowrap}
   .chat-model-picker select{flex:0 1 auto;width:clamp(88px,29vw,128px);min-width:0;max-width:128px;padding:4px 5px;font-size:9px}
   #chat-history-toggle,#chat-attach,#chat-send{display:inline-flex!important;flex:0 0 auto;width:auto!important;min-width:0;max-width:none;padding:5px 7px;font-size:10px;line-height:1.2;white-space:nowrap;justify-content:center}
   #chat-send{visibility:visible!important}
  }
  @media(max-width:380px){
   .chat-compose-tools{gap:4px}
   .chat-model-picker{font-size:9px}
   .chat-model-picker select{width:clamp(82px,27vw,104px);max-width:104px}
   #chat-history-toggle,#chat-attach,#chat-send{padding:5px 5px;font-size:9px}
  }
  /* Use the live visual viewport as the chat's actual height. The composer remains
     in the conversation flex layout, so the transcript never scrolls behind it. */
  @media(max-width:760px){
   html.lokal-chat-active,body.lokal-chat-active{height:100%;overflow:hidden!important;overscroll-behavior:none}
   body.lokal-chat-active #page-chat{
    position:fixed!important;inset-inline:0!important;top:var(--lokal-chat-vv-top,0px)!important;
    bottom:auto!important;width:100vw!important;height:var(--lokal-chat-vv-height,100dvh)!important;
    min-height:0!important;max-height:var(--lokal-chat-vv-height,100dvh)!important;
    overflow:hidden!important;display:flex!important;flex-direction:column!important;padding:0 0 env(safe-area-inset-bottom,0px)!important
   }
   body.lokal-chat-active #page-chat>.welcome,body.lokal-chat-active #page-chat>.notice{display:none!important}
   body.lokal-chat-active #page-chat .chat-workspace{display:flex!important;flex:1 1 auto;min-height:0;height:100%;overflow:hidden}
   body.lokal-chat-active #page-chat .chat-conversation{display:flex;flex:1 1 auto;min-height:0;height:100%;overflow:hidden;gap:8px;padding:10px}
   body.lokal-chat-active #page-chat .chat-transcript{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto;overscroll-behavior:contain;padding:12px 4px 16px!important;scroll-padding-bottom:16px}
   body.lokal-chat-active #page-chat .chat-compose-box{position:relative!important;inset:auto!important;width:100%!important;margin:0!important;flex:0 0 auto!important;z-index:auto!important}
   body.lokal-chat-active #page-chat .chat-live-status{flex:0 0 auto}
  }

 `;
 const previousStyle=document.getElementById(style.id);
 if(previousStyle)previousStyle.textContent=style.textContent;
 else document.head.append(style);

 let activeObjectUrls=[];
 const chatImageProgress=document.createElement("div");
 chatImageProgress.hidden=true;chatImageProgress.setAttribute("role","status");chatImageProgress.setAttribute("aria-live","polite");
 chatImageProgress.style.cssText="display:none;margin:10px 0;padding:12px;border:1px solid #28536a;border-radius:13px;background:linear-gradient(135deg,#10242e,#0b1720);color:#e5f7f5;font-size:10px;line-height:1.8";
 chatImageProgress.innerHTML='<div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:8px"><b>روند ویرایش تصویر</b><small data-chat-progress-stage></small></div><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px"><span data-chat-step="1" style="padding:6px 3px;text-align:center;border:1px solid #29414b;border-radius:8px;color:#829ba1">۱ · آماده‌سازی</span><span data-chat-step="2" style="padding:6px 3px;text-align:center;border:1px solid #29414b;border-radius:8px;color:#829ba1">۲ · پردازش</span><span data-chat-step="3" style="padding:6px 3px;text-align:center;border:1px solid #29414b;border-radius:8px;color:#829ba1">۳ · ذخیره خروجی</span></div><div style="height:5px;margin-top:9px;border-radius:9px;background:#1b3039;overflow:hidden"><i data-chat-progress-fill style="display:block;height:100%;width:0;background:linear-gradient(90deg,#29d9ad,#48b7f2);transition:width .3s"></i></div><small data-chat-progress-note style="display:block;margin-top:8px;color:#a7c7cb"></small>';
 chatStatus?.insertAdjacentElement("afterend",chatImageProgress);
 const setChatImageProgress=(stage,note)=>{
  const current=Math.max(1,Math.min(3,Number(stage)||1));chatImageProgress.hidden=false;chatImageProgress.style.display="block";
  chatImageProgress.querySelector("[data-chat-progress-stage]").textContent="مرحله "+current.toLocaleString("fa-IR")+" از ۳";
  chatImageProgress.querySelector("[data-chat-progress-note]").textContent=note||"در حال انجام…";
  chatImageProgress.querySelector("[data-chat-progress-fill]").style.width=(current*33.333)+"%";
  chatImageProgress.querySelectorAll("[data-chat-step]").forEach(node=>{const step=Number(node.dataset.chatStep||0);node.style.borderColor=step<current?"#267e69":step===current?"#3aabd0":"#29414b";node.style.background=step<current?"#102a25":step===current?"#12303b":"#08141b";node.style.color=step<=current?"#e9fbff":"#829ba1"});
 };
 const hideChatImageProgress=()=>{chatImageProgress.hidden=true;chatImageProgress.style.display="none"};
 const setChatStatus=(message,isError=false)=>{if(!chatStatus)return;const value=String(message||"");chatStatus.textContent=/^در حال (ارسال پیام|دریافت پاسخ هوش مصنوعی)/.test(value)?"":value;chatStatus.style.color=isError?"#ffb8c2":"#91aaa9"};
 let activeSpeechButton=null;
 const stopChatSpeech=()=>{
  if("speechSynthesis" in window)window.speechSynthesis.cancel();
  if(activeSpeechButton){activeSpeechButton.dataset.speaking="false";activeSpeechButton.innerHTML='<span class="chat-action-icon" aria-hidden="true">🔊</span><span>بلندخوانی</span>';activeSpeechButton=null}
 };
 const copyChatText=async(value)=>{
  const text=String(value||"");
  try{
   if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
   else{
    const field=document.createElement("textarea");field.value=text;field.setAttribute("readonly","");
    field.style.position="fixed";field.style.opacity="0";document.body.append(field);field.select();
    const copied=document.execCommand("copy");field.remove();if(!copied)throw new Error("copy_failed");
   }
   return true;
  }catch{return false}
 };
 const addChatMessage=(role,content,attachment=null)=>{
  const bubble=document.createElement("div");
  bubble.className="chat-message "+(role==="user"?"user":"assistant");
  const messageText=String(content||"");
  const text=document.createElement("div");text.textContent=messageText;bubble.append(text);
  if(role!=="user"){
   const actions=document.createElement("div");actions.className="chat-message-actions";
   const copy=document.createElement("button");copy.type="button";copy.className="chat-message-action";
   copy.innerHTML='<span class="chat-action-icon" aria-hidden="true">⧉</span><span>کپی</span>';
   copy.setAttribute("aria-label","کپی پاسخ بات");
   copy.addEventListener("click",async()=>{
    copy.disabled=true;const ok=await copyChatText(messageText);copy.disabled=false;
    copy.innerHTML=ok?'<span class="chat-action-icon" aria-hidden="true">✓</span><span>کپی شد</span>':'<span class="chat-action-icon" aria-hidden="true">⧉</span><span>کپی نشد</span>';
    window.setTimeout(()=>{copy.innerHTML='<span class="chat-action-icon" aria-hidden="true">⧉</span><span>کپی</span>'},1600);
   });
   const speak=document.createElement("button");speak.type="button";speak.className="chat-message-action";
   speak.innerHTML='<span class="chat-action-icon" aria-hidden="true">🔊</span><span>بلندخوانی</span>';
   speak.setAttribute("aria-label","خواندن پاسخ بات با صدا");
   if(!("speechSynthesis" in window)||!("SpeechSynthesisUtterance" in window)){speak.disabled=true;speak.title="بلندخوانی در این مرورگر پشتیبانی نمی‌شود"}
   else speak.addEventListener("click",()=>{
    if(speak.dataset.speaking==="true"){stopChatSpeech();return}
    stopChatSpeech();
    const utterance=new SpeechSynthesisUtterance(messageText);
    utterance.lang="fa-IR";utterance.rate=0.95;
    activeSpeechButton=speak;speak.dataset.speaking="true";
    speak.innerHTML='<span class="chat-action-icon" aria-hidden="true">■</span><span>توقف</span>';
    utterance.onend=utterance.onerror=()=>{if(activeSpeechButton===speak){speak.dataset.speaking="false";speak.innerHTML='<span class="chat-action-icon" aria-hidden="true">🔊</span><span>بلندخوانی</span>';activeSpeechButton=null}};
    window.speechSynthesis.speak(utterance);
   });
   actions.append(copy,speak);bubble.append(actions);
  }
  const attachments=Array.isArray(attachment)?attachment:attachment?[attachment]:[];
  attachments.forEach(item=>{
   const imageUrl=item?.signed_url||item?.preview_url;if(!imageUrl||!String(item.mime_type||"").startsWith("image/"))return;
   const image=document.createElement("img");image.className="chat-message-attachment";
   image.src=imageUrl;image.alt=item.original_filename||"تصویر پیوست‌شده";
   image.loading="lazy";bubble.append(image);
  });
  chatTranscript.append(bubble);scrollChatToBottom();return bubble;
 };
 const renderAttachmentHistory=(attachments=[])=>{
  const ready=(attachments||[]).filter(item=>item?.signed_url&&String(item.mime_type||"").startsWith("image/"));
  if(!ready.length)return;
  const wrap=document.createElement("div");wrap.className="chat-attachment-history";
  ready.forEach(item=>{
   const link=document.createElement("a");link.href=item.signed_url;link.target="_blank";link.rel="noopener";
   const image=document.createElement("img");image.src=item.signed_url;image.alt=item.original_filename||"تصویر پیوست";
   const name=document.createElement("span");name.textContent=item.original_filename||"تصویر پیوست";
   link.append(image,name);wrap.append(link);
  });
  chatTranscript.append(wrap);
 };
 const renderChatHistory=(messages,attachments=[])=>{
  chatTranscript.replaceChildren();
  if(!messages?.length){
   const empty=document.createElement("div");empty.className="chat-empty-state";
   const heading=document.createElement("b");heading.textContent="سلام! من دستیار هوشمند LOKAL AI هستم.";
   empty.append(heading,document.createTextNode("سؤال یا ایده‌ات را بنویس تا شروع کنیم."));
   chatTranscript.append(empty);
  }else messages.forEach(item=>{
   const linked=(attachments||[]).filter(file=>file.message_id===item.id);
   addChatMessage(item.role,item.content,linked);
  });
  renderAttachmentHistory((attachments||[]).filter(file=>!file.message_id));
  scrollChatToBottom();
 };
 const renderSelectedImage=()=>{
  if(!attachmentPreview)return;
  attachmentPreview.replaceChildren();
  if(!selectedImageFiles.length){attachmentPreview.hidden=true;return}
  attachmentPreview.classList.add("chat-selected-images");
  selectedImageFiles.forEach((file,index)=>{
   const item=document.createElement("div");item.className="chat-selected-attachment";
   const image=document.createElement("img");image.src=selectedImageUrls[index];image.alt="پیش‌نمایش تصویر "+(index+1);
   const label=document.createElement("span");label.textContent=(index+1)+". "+file.name+" · "+(file.size/1024/1024).toFixed(1)+" MB";
   const remove=document.createElement("button");remove.type="button";remove.dataset.removeChatImage=String(index);remove.textContent="حذف";remove.setAttribute("aria-label","حذف تصویر "+(index+1));
   item.append(image,label,remove);attachmentPreview.append(item);
  });
  attachmentPreview.hidden=false;
 };
 attachmentPreview?.addEventListener("click",event=>{
  const button=event.target.closest("[data-remove-chat-image]");if(!button)return;
  const index=Number(button.dataset.removeChatImage);if(!Number.isInteger(index)||index<0||index>=selectedImageFiles.length)return;
  const url=selectedImageUrls[index];if(url){URL.revokeObjectURL(url);activeObjectUrls=activeObjectUrls.filter(item=>item!==url)}
  selectedImageFiles.splice(index,1);selectedImageUrls.splice(index,1);uploadedAttachments.splice(index,1);
  renderSelectedImage();setChatStatus(selectedImageFiles.length?("تصویر حذف شد؛ "+selectedImageFiles.length+" تصویر باقی مانده است."): "تصویر انتخاب‌شده حذف شد.");
 });
 const clearSelectedImage=({preserveUploadedAttachments=false}={})=>{
  activeObjectUrls.forEach(url=>URL.revokeObjectURL(url));activeObjectUrls=[];
  selectedImageFiles=[];selectedImageUrls=[];
  if(!preserveUploadedAttachments)uploadedAttachments=[];
  if(attachmentInput)attachmentInput.value="";
  renderSelectedImage();
 };
 const loadChatHistoryList=async(session)=>{
  if(!chatHistoryList||!session)return;
  chatHistoryList.replaceChildren();
  const loading=document.createElement("div");loading.className="empty";loading.textContent="در حال دریافت گفتگوها…";chatHistoryList.append(loading);
  try{
   const result=await callArmexApi(session,"?action=conversations");
   chatHistoryList.replaceChildren();
   if(!Array.isArray(result.conversations)||!result.conversations.length){
    const empty=document.createElement("div");empty.className="empty";empty.textContent="هنوز گفتگویی نداری.";chatHistoryList.append(empty);return;
   }
   result.conversations.forEach(item=>{
    const button=document.createElement("button");button.type="button";
    button.className="chat-history-item"+(item.id===activeChatConversationId?" active":"");
    button.dataset.conversationId=item.id;button.textContent=item.title||"گفتگوی جدید";
    chatHistoryList.append(button);
   });
  }catch(error){
   chatHistoryList.replaceChildren();const empty=document.createElement("div");empty.className="empty";
   empty.textContent="دریافت تاریخچه ممکن نشد: "+String(error?.message||"خطای سرویس");
   chatHistoryList.append(empty);
  }
 };
 const openChatHistory=async(id,session)=>{
  setChatStatus("در حال بارگذاری گفتگو…");
  try{
   const result=await callArmexApi(session,"?action=conversation&id="+encodeURIComponent(id));
   if(result.success!==true||!Array.isArray(result.messages))throw new Error("پاسخ تاریخچه معتبر نیست.");
   activeChatConversationId=id;setChatTitle(result.conversation?.title||"گفتگو");
   clearSelectedImage();
   const historicalImages=(result.attachments||[]).filter(item=>item?.signed_url&&String(item.mime_type||"").startsWith("image/"));
   const lastImageMessage=[...(result.messages||[])].reverse().find(message=>historicalImages.some(item=>item.message_id===message.id));
   lastImageContext=lastImageMessage?historicalImages.filter(item=>item.message_id===lastImageMessage.id).slice(0,3):[];
   window.LOKAL_PROMPT_REFERENCE_IMAGE_URL=lastImageContext[0]?.signed_url||"";
   window.LOKAL_PROMPT_REFERENCE_IMAGE_URLS=lastImageContext.map(item=>item.signed_url);
   window.LOKAL_PROMPT_REFERENCE_ATTACHMENT_IDS=lastImageContext.map(item=>item.id);
   window.LOKAL_PROMPT_REFERENCE_CONVERSATION_ID=activeChatConversationId;
   renderChatHistory(result.messages,result.attachments||[]);
   await loadChatHistoryList(session);setChatStatus("");
  }catch(error){setChatStatus("بارگذاری گفتگو انجام نشد: "+String(error?.message||error),true)}
 };
 const ensureConversationForAttachment=async(session)=>{
  if(activeChatConversationId)return activeChatConversationId;
  const created=await callArmexApi(session,"",{action:"create_conversation",title:"گفتگو با تصویر"});
  if(created.success!==true||!created.conversation?.id)throw new Error("ساخت گفتگوی امن برای بارگذاری تصویر ناموفق بود.");
  activeChatConversationId=created.conversation.id;
  setChatTitle(created.conversation.title||"گفتگو با تصویر");
  // History refresh is not required to upload; do it in the background so it
  // cannot add another network round-trip to the critical upload path.
  void loadChatHistoryList(session);
  return activeChatConversationId;
 };
 const uploadSelectedImages=async(session)=>{
  if(!selectedImageFiles.length)return [];
  const conversationId=await ensureConversationForAttachment(session);
  const completedAttachments=selectedImageFiles.map((_,index)=>uploadedAttachments[index]||null);
  for(let index=0;index<selectedImageFiles.length;index++){
   if(completedAttachments[index])continue;
   const file=selectedImageFiles[index];
   setChatStatus("در حال آماده‌سازی امن تصویر "+(index+1)+" از "+selectedImageFiles.length+"…");
   const init=await callArmexApi(session,"",{
    action:"create_media_upload",
    conversation_id:conversationId,
    mime_type:file.type,
    filename:file.name,
    size_bytes:file.size
   });
   if(init?.success!==true||!init.attachment_id||!init.path||!init.token||!init.bucket){
    throw new Error(init?.error||"آماده‌سازی امن تصویر "+(index+1)+" ناموفق بود.");
   }
   setChatStatus("در حال انتقال مستقیم تصویر "+(index+1)+" از "+selectedImageFiles.length+"…");
   const {error:uploadError}=await supabase.storage.from(init.bucket).uploadToSignedUrl(
    init.path,init.token,file,{contentType:file.type,cacheControl:"3600"}
   );
   if(uploadError)throw new Error("ارسال تصویر "+(index+1)+" ناموفق بود: "+uploadError.message);
   setChatStatus("در حال تأیید تصویر "+(index+1)+" از "+selectedImageFiles.length+"…");
   const result=await callArmexApi(session,"",{action:"complete_media_upload",attachment_id:init.attachment_id});
   if(result?.success!==true||!result?.attachment?.id||!result?.attachment?.signed_url){
    throw new Error(result?.error||"ثبت نهایی تصویر "+(index+1)+" ناموفق بود.");
   }
   completedAttachments[index]=result.attachment;
   uploadedAttachments=completedAttachments.slice();
  }
  window.LOKAL_PROMPT_REFERENCE_IMAGE_URLS=completedAttachments.map(item=>item.signed_url);
  window.LOKAL_PROMPT_REFERENCE_IMAGE_URL=completedAttachments[0]?.signed_url||"";
  window.LOKAL_PROMPT_REFERENCE_ATTACHMENT_IDS=completedAttachments.map(item=>item.id);
  window.LOKAL_PROMPT_REFERENCE_CONVERSATION_ID=conversationId;
  window.LOKAL_PROMPT_REFERENCE_IMAGE=null;
  return completedAttachments;
 };
 const persistEditedImageInConversation=async(session,imageUrl)=>{
  const conversationId=await ensureConversationForAttachment(session);
  const response=await fetch(imageUrl,{cache:"no-store"});
  if(!response.ok)throw new Error("ذخیره خروجی ویرایش در تاریخچه گفتگو ناموفق بود.");
  const blob=await response.blob();
  const mimeType=["image/jpeg","image/png","image/webp"].includes(blob.type)?blob.type:"image/jpeg";
  const filename="lokal-ai-edited-image."+({ "image/png":"png","image/webp":"webp" }[mimeType]||"jpg");
  const init=await callArmexApi(session,"",{action:"create_media_upload",conversation_id:conversationId,
   mime_type:mimeType,filename,size_bytes:blob.size});
  if(init.success!==true||!init.attachment_id||!init.path||!init.token||!init.bucket)throw new Error("آماده‌سازی ذخیره خروجی ویرایش ناموفق بود.");
  const {error:uploadError}=await supabase.storage.from(init.bucket).uploadToSignedUrl(
   init.path,init.token,blob,{contentType:mimeType,cacheControl:"3600"}
  );
  if(uploadError)throw new Error("ذخیره خروجی ویرایش انجام نشد: "+uploadError.message);
  const completed=await callArmexApi(session,"",{action:"complete_media_upload",attachment_id:init.attachment_id});
  if(completed.success!==true||!completed.attachment?.signed_url)throw new Error("تأیید ذخیره خروجی ویرایش ناموفق بود.");
  return completed.attachment;
 };
 const runChatImageEdit=async(session,prompt,attachments)=>{
  const imageList=Array.isArray(attachments)?attachments:attachments?[attachments]:[];
  if(imageList.length<1||imageList.length>3)throw new Error("برای ویرایش هم‌زمان باید ۱ تا ۳ تصویر انتخاب شود.");
  const quote=await callArmexApi(session,"",{action:"zharf_image_edit_quote",model:"muse-image-edit",input_count:imageList.length});
  if(quote?.success!==true||!Number.isFinite(Number(quote.price_toman)))throw new Error(quote?.error||"تعرفه زنده ویرایش تصویر قابل تأیید نیست؛ هیچ اعتباری کسر نشد.");
  const price=Number(quote.price_toman);
  const approved=typeof window.confirm==="function"&&window.confirm("ویرایش "+imageList.length+" تصویر با Muse Image انجام می‌شود. هزینه نهایی: "+price.toLocaleString("fa-IR")+" تومان. ادامه می‌دهی؟");
  if(!approved)throw new Error("درخواست ویرایش لغو شد؛ هیچ اعتباری کسر نشد.");
  setChatImageProgress(1,"تعرفه تأیید شد؛ در حال آماده‌سازی امن "+imageList.length+" تصویر مرجع…");
  setChatStatus("ویرایش با Muse Image · "+price.toLocaleString("fa-IR")+" تومان · در حال آماده‌سازی تصاویر…");
  const conversationId=await ensureConversationForAttachment(session);
  const queued=await callArmexApi(session,"",{action:"zharf_image_edit",model:"muse-image-edit",request_id:crypto.randomUUID(),
   conversation_id:conversationId,attachment_ids:imageList.map(item=>item.id),prompt});
  if(queued?.success!==true||!queued?.job?.id){
   throw new Error(queued?.error||"ثبت درخواست ویرایش تصویر با مدل ژرف ناموفق بود.");
  }
  setChatImageProgress(2,"درخواست ثبت شد؛ مدل تجاری ژرف در حال ویرایش تصویر است…");
  const started=Date.now();
  while(Date.now()-started<240000){
   await new Promise(resolve=>setTimeout(resolve,3000));
   const status=await callArmexApi(session,"?action=image_edit_status&job_id="+encodeURIComponent(queued.job.id));
   const job=status?.job;
   if(status?.success!==true||!job)throw new Error("وضعیت پردازش تصویر دریافت نشد.");
   if(job.status==="completed"&&job.image_url){setChatImageProgress(3,"ویرایش تمام شد؛ خروجی در حال انتقال به تاریخچه گفتگو است…");return job.image_url;}
   if(job.status==="failed"){
    const code=String(job.error_code||"");
    if(/429|quota|capacity/i.test(code))throw new Error("ظرفیت مدل تجاری ژرف برای ویرایش تصویر فعلاً در دسترس نیست؛ بعداً دوباره تلاش کن.");
    if(/OUTPUT_FLAGGED|PROVIDER_FLAGGED/i.test(code))throw new Error("این ترکیب تصویر و متن توسط فیلتر ایمنی مدل پذیرفته نشد. این پیام لزوماً به معنی نامناسب بودن تصویر نیست؛ متن درخواست یا تصویر مرجع را کمی تغییر بده و دوباره تلاش کن.");
    throw new Error("موتور ویرایش نتوانست تصویر را پردازش کند. لطفاً دوباره تلاش کن.");
   }
   setChatImageProgress(2,job.status==="processing"?"مدل تجاری ژرف در حال ویرایش تصویر است…":"درخواست ویرایش تصویر ژرف در صف پردازش است…");
   setChatStatus(job.status==="processing"?"مدل تجاری ژرف در حال ویرایش تصویر است…":"درخواست ویرایش تصویر ژرف در صف پردازش است…");
  }
  throw new Error("پردازش تصویر طول کشید؛ نتیجه را از تاریخچه ویرایش تصویر پیگیری کن.");
 };
 const sendChatMessage=async()=>{
  const typedMessage=chatInput?.value?.trim()||"";
  if((!typedMessage&&!selectedImageFiles.length&&!uploadedAttachments.length)||chatRequestBusy)return;
  const hasSelectedImages=selectedImageFiles.length>0||uploadedAttachments.length>0;
  const message=typedMessage||(hasSelectedImages?"لطفاً این تصاویر را بررسی و توصیف کن.":"");
  chatRequestBusy=true;chatSend.disabled=true;if(attachButton)attachButton.disabled=true;
  const {data:{session}}=await supabase.auth.getSession();
  if(!session){chatRequestBusy=false;chatSend.disabled=false;if(attachButton)attachButton.disabled=false;setChatStatus("برای استفاده از چت ابتدا وارد حساب کاربری شو.",true);return}
  const optimisticBubble=addChatMessage("user",message);
  if(chatInput)chatInput.value="";
  setChatStatus("");
  try{
   await ensureSecureApi(session);
   const wantsImageEdit=isImageEditRequest(typedMessage);
   const attachments=selectedImageFiles.length?await uploadSelectedImages(session):uploadedAttachments.filter(Boolean);
   attachments.forEach(item=>{const imageUrl=item?.signed_url||item?.preview_url;if(!imageUrl||!String(item.mime_type||"").startsWith("image/"))return;const image=document.createElement("img");image.className="chat-message-attachment";image.src=imageUrl;image.alt=item.original_filename||"تصویر پیوست‌شده";image.loading="lazy";optimisticBubble.append(image)});
   if(attachments.length){clearSelectedImage({preserveUploadedAttachments:true});scrollChatToBottom();}
   const imageForEdit=attachments.length?attachments:(Array.isArray(lastImageContext)?lastImageContext:lastImageContext?[lastImageContext]:[]);
   if(wantsImageEdit&&!imageForEdit.length){
    addChatMessage("assistant","حتماً؛ عکس یا عکس‌ها رو هم بفرست تا ویرایششون کنم.");
    setChatStatus("برای ویرایش تصویر، حداقل یک عکس لازمه. این پیام به چت متنی ارسال نشد و اعتباری مصرف نکرد.");
    return;
   }
   if(wantsImageEdit){
    const conversationId=await ensureConversationForAttachment(session);
    const editMessageRequestId=crypto.randomUUID();
    const savedPrompt=await callArmexApi(session,"",{action:"save_chat_message",conversation_id:conversationId,
     request_id:editMessageRequestId,role:"user",content:typedMessage,model:"lokal-zharf-image-edit",
     attachment_ids:imageForEdit.map(item=>item.id)});
    if(savedPrompt?.success!==true)throw new Error(savedPrompt?.error||"ثبت درخواست ویرایش در تاریخچه گفتگو ناموفق بود.");
     const outputUrl=await runChatImageEdit(session,typedMessage,imageForEdit);
    setChatStatus("در حال ذخیره نتیجه در تاریخچه گفتگو…");
    const savedOutput=await persistEditedImageInConversation(session,outputUrl);
    hideChatImageProgress();
    const completionNote="انجام شد؛ این نسخه هم به تاریخچه گفتگوت اضافه شد.";
    const savedNote=await callArmexApi(session,"",{action:"save_chat_message",conversation_id:conversationId,
     request_id:crypto.randomUUID(),role:"assistant",content:completionNote,model:"lokal-zharf-image-edit",attachment_id:savedOutput.id});
    addChatMessage("assistant",completionNote,savedOutput);
    lastImageContext=[savedOutput];
    window.LOKAL_PROMPT_REFERENCE_IMAGE_URL=savedOutput?.signed_url||"";
    window.LOKAL_PROMPT_REFERENCE_IMAGE_URLS=lastImageContext.map(item=>item.signed_url).filter(Boolean);
    window.LOKAL_PROMPT_REFERENCE_ATTACHMENT_IDS=[savedOutput.id];
    window.LOKAL_PROMPT_REFERENCE_CONVERSATION_ID=conversationId;
    chatInput.value="";clearSelectedImage();
    setChatStatus(savedNote?.success===true?"ویرایش تصویر کامل شد · درخواست و نتیجه در تاریخچه ذخیره شدند.":"تصویر ذخیره شد؛ ثبت متن نتیجه در تاریخچه کامل نشد.");
    await loadChatHistoryList(session);
    return;
   }
   setChatStatus(attachments.length?"در حال ارسال پیام همراه تصویر به سرویس…":"در حال ارسال پیام به سرویس…");
   const safeMessage=String(message||"").trim();
   if(!safeMessage||safeMessage.length>12000)throw new Error("متن پیام برای ارسال معتبر نیست؛ لطفاً دوباره تلاش کن.");
   const payload={request_id:crypto.randomUUID(),message:safeMessage,model:chatModelSelect?.value||"gemma-4-e2b",max_tokens:1200};
   if(activeChatConversationId)payload.conversation_id=activeChatConversationId;
   if(attachments.length)payload.attachment_ids=attachments.map(item=>item.id);
   const result=await callArmexApi(session,"",payload);
   setChatStatus("در حال دریافت پاسخ هوش مصنوعی…");
   if(result.success!==true||!result.answer||!result.conversation_id){
    if(result.pending)throw new Error("درخواستت در حال بررسی است؛ برای جلوگیری از اجرای تکراری، پیام را دوباره ارسال نکن.");
    throw new Error(result.error||"پاسخ معتبر از سرویس چت دریافت نشد.");
   }
   activeChatConversationId=result.conversation_id;
   if(attachments.length)lastImageContext=attachments;
   addChatMessage("assistant",result.answer);
   clearSelectedImage();setChatTitle("گفتگو");
   const creditsCharged=Number(result.usage?.credits_charged??0);
   setChatStatus(creditsCharged===0?"پاسخ آماده شد · چت رایگان بود.":"پاسخ آماده شد · "+creditsCharged.toLocaleString("fa-IR")+" اعتبار مصرف شد.");
   void Promise.all([loadWalletBalance(session),loadChatHistoryList(session)]).catch(error=>console.warn("Chat background refresh failed",error));
  }catch(error){
   hideChatImageProgress();
   setChatStatus(String(error?.message||"ارسال پیام ناموفق بود."),true);
   await loadWalletBalance(session);
  }finally{
   chatRequestBusy=false;chatSend.disabled=false;if(attachButton)attachButton.disabled=false;
  }
 };
 document.getElementById("chat-new")?.addEventListener("click",()=>{
  closeHistoryDrawer();
  if(selectedImageFiles.length||uploadedAttachments.length){setChatStatus("تصاویر پیوست‌شده هنوز ارسال نشده‌اند؛ ابتدا همان پیام را ارسال کن.",true);return}
  activeChatConversationId=null;lastImageContext=[];window.LOKAL_PROMPT_REFERENCE_IMAGE_URL="";window.LOKAL_PROMPT_REFERENCE_IMAGE_URLS=[];window.LOKAL_PROMPT_REFERENCE_ATTACHMENT_IDS=[];window.LOKAL_PROMPT_REFERENCE_CONVERSATION_ID="";setChatTitle("گفتگوی جدید");clearSelectedImage();renderChatHistory([]);
  setChatStatus("");chatHistoryList?.querySelectorAll(".chat-history-item").forEach(item=>item.classList.remove("active"));
 });
 chatHistoryList?.addEventListener("click",async event=>{
  const button=event.target.closest("[data-conversation-id]");if(!button)return;
  if(selectedImageFiles.length||uploadedAttachments.length){setChatStatus("ابتدا تصاویر پیوست‌شده را ارسال کن؛ سپس می‌توانی گفتگوی دیگری باز کنی.",true);return}
  const {data:{session}}=await supabase.auth.getSession();
  if(session){await openChatHistory(button.dataset.conversationId,session);closeHistoryDrawer()}
 });
 attachButton?.addEventListener("click",()=>{
  if(selectedImageFiles.length>=3){setChatStatus("حداکثر سه تصویر را می‌توانی هم‌زمان ارسال کنی.");return}
  attachmentInput?.click();
 });
 attachmentInput?.addEventListener("change",()=>{
  const files=Array.from(attachmentInput.files||[]);
  if(!files.length)return;
  if(selectedImageFiles.length+files.length>3){setChatStatus("حداکثر سه تصویر را می‌توانی هم‌زمان ارسال کنی.",true);attachmentInput.value="";return}
  const invalid=files.find(file=>!["image/jpeg","image/png","image/webp"].includes(file.type));
  if(invalid){setChatStatus("فقط تصاویر JPG، PNG و WebP پشتیبانی می‌شوند.",true);attachmentInput.value="";return}
  const oversized=files.find(file=>file.size<=0||file.size>20*1024*1024);
  if(oversized){setChatStatus("حجم هر تصویر باید حداکثر ۲۰ مگابایت باشد.",true);attachmentInput.value="";return}
  files.forEach(file=>{
   selectedImageFiles.push(file);
   const url=URL.createObjectURL(file);selectedImageUrls.push(url);activeObjectUrls.push(url);
   uploadedAttachments.push(null);
  });
  renderSelectedImage();setChatStatus(files.length+" تصویر اضافه شد؛ متن دلخواهت را بنویس و ارسال کن.");
  attachmentInput.value="";
 });
 chatSend?.addEventListener("click",sendChatMessage);
 chatInput?.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.shiftKey){event.preventDefault();sendChatMessage()}});
 document.querySelectorAll('[data-page="chat"]').forEach(button=>button.addEventListener("click",async()=>{
  const {data:{session}}=await supabase.auth.getSession();if(session)await loadChatHistoryList(session);
 }));
 supabase.auth.onAuthStateChange((event,session)=>{
  if(event==="SIGNED_IN"&&session)void loadChatHistoryList(session);
  if(event==="SIGNED_OUT"){document.body.classList.remove("lokal-chat-active");document.documentElement.classList.remove("lokal-chat-active");activeChatConversationId=null;lastImageContext=[];window.LOKAL_PROMPT_REFERENCE_IMAGE_URL="";window.LOKAL_PROMPT_REFERENCE_IMAGE_URLS=[];window.LOKAL_PROMPT_REFERENCE_ATTACHMENT_IDS=[];window.LOKAL_PROMPT_REFERENCE_CONVERSATION_ID="";window.LOKAL_PROMPT_REFERENCE_IMAGE=null;clearSelectedImage();chatHistoryList?.replaceChildren();renderChatHistory([]);setChatStatus("")}
 });
 // Always render the initial empty state so the transcript is not blank on first visit.
  renderChatHistory([]);
  void supabase.auth.getSession().then(({data:{session}})=>{if(session)void loadChatHistoryList(session)});
}
