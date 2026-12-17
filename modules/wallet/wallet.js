.wallet-shortcut{display:inline-flex;align-items:center;gap:7px;min-height:36px}
.wallet-shortcut>span:first-child{font-size:19px;line-height:1;color:#8fffe1}
.wallet-shortcut-label{font-size:11px}
#page-wallet .wallet-overview{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:0 0 16px}
#page-wallet .wallet-overview strong{display:block;font-size:clamp(22px,4vw,30px);margin-top:7px;color:#eafffa}
.wallet-methods{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.wallet-method{margin:0;min-width:0;position:relative;overflow:hidden}
.wallet-method-icon{width:48px;height:48px;display:grid;place-items:center;border-radius:15px;background:linear-gradient(145deg,#19d9ae26,#268fdf29);border:1px solid #258d8980;color:#8fffe1;font-size:26px;margin-bottom:16px}
.wallet-method .eyebrow{font-size:9px}
.wallet-method h2{font-size:18px;margin:8px 0}
.wallet-method>p{min-height:44px}
.wallet-destination{display:flex;flex-direction:column;gap:8px;padding:14px;margin-top:14px;border:1px dashed #31584e;border-radius:13px;background:#071016;min-height:88px;justify-content:center}
.wallet-destination-label{font-size:10px;color:#8ba8aa}
.wallet-destination strong{font-size:12px;line-height:1.9;color:#d9eeeb;overflow-wrap:anywhere}
.wallet-method-foot{display:flex;align-items:center;justify-content:flex-start;margin-top:13px}
.wallet-safety{border-color:#31584e}
.wallet-safety h3{margin-bottom:8px}
@media(max-width:680px){
 .wallet-shortcut{padding:8px 10px}
 .wallet-shortcut-label{font-size:10px}
 .wallet-methods{grid-template-columns:1fr}
 #page-wallet .wallet-overview{align-items:flex-start}
}

.wallet-destination-value{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.wallet-destination-value strong{min-width:0;flex:1;direction:ltr;text-align:left;font-family:Arial,Tahoma,sans-serif;letter-spacing:.35px}
.wallet-copy{flex:none;border:1px solid #31584e;border-radius:9px;background:#10251f;color:#a8ffe5;padding:7px 10px;font-size:10px;white-space:nowrap}
.wallet-copy:hover{border-color:#28e2b4;background:#12372f}
.wallet-copy-status{min-height:16px;color:#8fffe1;font-size:10px}

.wallet-upload-receipt{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:9px 13px;border:1px solid #31584e;border-radius:11px;background:#10251f;color:#a8ffe5;font-size:11px;font-weight:700;}
.wallet-upload-receipt>span{font-size:20px;line-height:1;}
.wallet-upload-receipt:disabled{opacity:.62;cursor:not-allowed;}
.wallet-upload-note{display:block;color:#91a8ad;font-size:10px;line-height:1.8;margin-top:5px;}

.wallet-crypto-panel{margin-top:16px;border-color:#31584e}
.wallet-crypto-panel h2{font-size:18px;margin:8px 0}
.wallet-crypto-form{display:grid;gap:9px;margin-top:16px;max-width:620px}
.wallet-crypto-form .field-label{margin:4px 0 0}
.wallet-crypto-form .wallet-send-receipt{width:100%;margin-top:5px}
.wallet-crypto-form .wallet-payment-status{min-height:20px}


/* Toman wallet split: image gift is isolated from the paid video wallet. */
.wallet-overview{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.wallet-balance-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;flex:1;min-width:min(100%,420px)}
.wallet-balance-card{display:grid;gap:7px;min-width:0;padding:16px;border:1px solid #31584e;border-radius:15px;background:#071713}
.wallet-balance-card.paid-wallet{border-color:#344b62;background:#091622}
.wallet-balance-card span{font-size:11px;color:#a9c4c2}
.wallet-balance-card strong{font-size:clamp(18px,2.4vw,25px);color:#a6f5dc;overflow-wrap:anywhere}
.wallet-balance-card.paid-wallet strong{color:#b8d7ff}
.wallet-balance-card small{font-size:10px;color:var(--muted);line-height:1.8}
.workspace-credit{white-space:nowrap}
@media(max-width:680px){.wallet-overview{align-items:stretch}.wallet-balance-grid{grid-template-columns:1fr;min-width:100%}.wallet-overview>.btn{width:100%}}

.account-referral-panel{margin-top:16px;padding:18px;border:1px solid #31584e;border-radius:16px;background:linear-gradient(145deg,#10251f,#0a171d)}
.account-referral-panel h3{margin:0 0 9px;font-size:14px}
.account-referral-panel p{margin:8px 0}
.account-referral-code-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:12px;padding:12px;border:1px dashed #3a7466;border-radius:12px;background:#071713}
.account-referral-code-row strong{font-size:20px;letter-spacing:2px;color:#a6f5dc;direction:ltr}
@media(max-width:680px){.account-referral-code-row{align-items:stretch}.account-referral-code-row .btn{width:100%}}
