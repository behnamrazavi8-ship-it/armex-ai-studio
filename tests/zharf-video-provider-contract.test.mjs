import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../supabase/functions/armex-api/zharf-video-api.ts", import.meta.url), "utf8");
const index = await readFile(new URL("../supabase/functions/armex-api/index.ts", import.meta.url), "utf8");
const pricingEndpoint = await readFile(new URL("../functions/api/video-pricing.js", import.meta.url), "utf8");
const catalogModule = await readFile(new URL("../supabase/functions/_shared/zharf-video-catalog.js", import.meta.url), "utf8");
const alphaApi = await readFile(new URL("../supabase/functions/armex-api/alpha-video-api.ts", import.meta.url), "utf8");

test("selected live video models are explicitly allow-listed and retain their input modalities", () => {
  for (const id of ["seedance-2-5-flash-text-to-video-basic", "seedance-2-5-flash-image-to-video-basic", "kling-v4-flash-text-to-video", "kling-v4-flash-image-to-video", "minimax-h3-hyper-text-to-video", "minimax-h3-hyper-image-to-video", "wan-2-7-pro-image-to-video", "seedance-2-6-text-to-video-basic"]) {
    assert.ok(catalogModule.includes(`"${id}"`), `shared catalog missing ${id}`);
  }
  assert.ok(catalogModule.includes("export const V2V_MODEL_IDS = new Set(["));
  assert.ok(catalogModule.includes("V2V_MODEL_IDS.has(id)"));
  assert.match(catalogModule, /"minimax-h3-hyper-text-to-video": \{ min: 4, max: 15 \}/);
});

test("only provider-declared video-to-video models are active; Seedance 2.6 text-only edit is not V2V", async () => {
  for (const id of ["grok-imagine-video-edit", "flux-video-edit", "gemini-omni-flash-1-1-video-edit", "seedance-2-5-video-edit"]) {
    assert.ok(catalogModule.includes(`"${id}"`), `missing active V2V model ${id}`);
  }
  assert.ok(catalogModule.includes("V2V_MODEL_IDS.has(id)"));
  const activeV2V = catalogModule.slice(catalogModule.indexOf("export const V2V_MODEL_IDS"), catalogModule.indexOf("export const HISTORICAL_V2V_MODEL_IDS"));
  assert.match(activeV2V, /gemini-omni-flash-1-1-video-edit/);
  assert.match(activeV2V, /seedance-2-5-video-edit/);
  assert.match(catalogModule, /"gemini-omni-flash-1-1-video-edit": \{ min: null, max: 10 \}/);
  assert.match(catalogModule, /"seedance-2-5-video-edit": \{ min: 4, max: 30 \}/);
  assert.match(catalogModule, /sourceBounds\.min \?\? 1/);
  assert.ok(api.includes('const isV2V = modelType(model) === "v2v"'));
  const v2v = await readFile(new URL("../modules/video/zharf-v2v-studio.js", import.meta.url), "utf8");
  assert.match(v2v, /"seedance-2-5-video-edit"/);
  assert.doesNotMatch(v2v, /Seedance 2\.5 Video Edit is an upscaling model/);
});

test("Alpha saved-video history retrieves up to 500 records", () => {
  const historyBranch = alphaApi.slice(alphaApi.indexOf('if (action === "alpha_video_status" || action === "alpha_video_history")'));
  assert.match(historyBranch, /query = query\.order\("created_at", \{ ascending: false \}\)\.limit\(500\)/);
});

test("V2V submit failures clear only definitive pre-reservation pending markers", async () => {
  const studio = await readFile(new URL("../modules/video/zharf-v2v-studio.js", import.meta.url), "utf8");
  assert.ok(studio.includes("let session = null;"));
  assert.ok(studio.includes("const definitiveNoReservation = [400, 402, 422].includes(Number(error?.status))"));
  assert.ok(studio.includes('clearPending(session?.user?.id || "")'));
});

test("Zharf I2V and T2V use the documented server-side video API", () => {
  assert.match(api, /https:\/\/platform\.zharf\.ai\/v1/);
  assert.match(api, /\/video\/generations/);
  assert.match(catalogModule, /longcat-distilled-text-to-video/);
  assert.match(catalogModule, /wan-3-0-text-to-video/);
  assert.match(catalogModule, /longcat-distilled-image-to-video/);
  assert.match(catalogModule, /longcat-image-to-video/);
  assert.match(api, /duration_seconds/);
  assert.match(api, /aspect_ratio/);
  assert.match(api, /resolution/);
  assert.match(api, /providerResolutionPayload\(model, resolution, isT2V \? "t2v" : "i2v"\),[\s\S]{0,180}\.\.\.\(modelSupportsAudio \? \{ audio \} : \{\}\)/);
  assert.ok((api.match(/\.\.\.\(modelSupportsAudio \? \{ audio \} : \{\}\)/g) || []).length >= 2,
    "supported audio choices must be persisted and sent for both V2V and T2V/I2V");
});

test("video submission must match the exact price shown and accepted before any reservation", async () => {
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  const v2v = await readFile(new URL("../modules/video/zharf-v2v-studio.js", import.meta.url), "utf8");
  const acceptedGate = api.indexOf("acceptedPriceToman !== currentPriceToman");
  const unresolvedGate = api.indexOf("if (unresolvedSubmission)");
  const balanceCheck = api.indexOf('providerRequest(apiKey, "/balance"');
  const reserve = api.indexOf("armex_reserve_zharf_video_job");
  const providerPost = api.indexOf('providerRequest(apiKey, "/video/generations"');
  assert.match(api, /Number\(body\.accepted_price_toman\)/);
  assert.match(api, /error_code: "zharf_quote_changed"/);
  assert.ok(unresolvedGate >= 0 && unresolvedGate < acceptedGate, "unresolved paid jobs must be checked before quote mismatch handling");
  assert.ok(acceptedGate >= 0 && acceptedGate < balanceCheck);
  assert.ok(balanceCheck < reserve && reserve < providerPost);
  assert.match(studios, /accepted_price_toman:Number\(quote\.price_toman\)/);
  assert.match(studios, /dataset\.acceptedPriceToman = String\(quote\.price_toman\)/);
  assert.match(studios, /displayedAcceptedPrice !== Number\(quote\.price_toman\)/);
  assert.match(studios, /error_code === "zharf_quote_changed"/);
  assert.match(v2v, /accepted_price_toman: estimatedTotal/);
  assert.match(v2v, /displayedAcceptedPrice !== estimatedTotal/);
  assert.match(v2v, /error_code === "zharf_quote_changed"/);
});

test("Zharf generation reserves wallet credit before any provider POST", () => {
  assert.match(api, /ZHARF_API_KEY/);
  assert.match(api, /armex_reserve_zharf_video_job/);
  assert.match(api, /armex_mark_zharf_video_submission/);
  assert.ok(api.indexOf("armex_reserve_zharf_video_job") < api.indexOf('providerRequest(apiKey, "/video/generations"'));
  assert.match(api, /insufficient_credits/);
  assert.doesNotMatch(api, /ZHARF_VIDEO_ENABLED|lokal_payment_admin/);
  assert.match(index, /handleZharfVideoApi\(db, userId/);
});

test("Zharf I2V accepts only the caller's private, finalized image attachment", () => {
  assert.match(api, /armex_chat_attachments/);
  assert.match(api, /eq\("user_id", userId\)/);
  assert.match(api, /eq\("status", "ready"\)/);
  assert.match(api, /createSignedUrl/);
  assert.match(api, /image_url: imageUrl/);
  assert.match(api, /attachment_id/);
});

test("Zharf status polling is user-scoped, downloads output, and settles actual provider cost", () => {
  assert.match(api, /action === "zharf_video_status"/);
  assert.match(api, /eq\("user_id", userId\)/);
  assert.match(api, /provider_job_id/);
  assert.match(api, /armex_settle_zharf_video_job/);
  assert.match(api, /cost_zharf/);
  assert.match(api, /\/content\/0/);
  assert.match(api, /lokal-zharf-videos/);
  assert.match(api, /createSignedUrl/);
  assert.match(api, /armex_fail_zharf_video_job/);
});

test("Zharf content download failures log safe provider diagnostics without exposing credentials", () => {
  assert.match(api, /Zharf video content download rejected/);
  assert.match(api, /status: contentResponse\.status/);
  assert.match(api, /contentType: contentType/);
  assert.match(api, /providerCode: details\.code/);
  assert.match(api, /providerMessage: details\.message/);
  assert.match(api, /PROVIDER_VIDEO_DOWNLOAD_FAILED_HTTP_/);
  assert.match(api, /Bearer\\s\+\\S\+/);
  assert.match(api, /api\[_-\]\?key\|token\|secret/);
});

test("Zharf cancel uses provider DELETE and returns reserved credits only after cancellation", () => {
  assert.match(api, /zharf_video_cancel/);
  assert.match(api, /method: "DELETE"/);
  assert.match(api, /refundJob\(db, String\(local\.id\), "canceled"/);
  assert.match(index, /zharf_video_cancel/);
});

test("Zharf provider maximum-cost ceiling never cancels a job when the accepted estimate fits", () => {
  assert.match(api, /const exceedsAcceptedQuote = estimatedProviderCostToman > acceptedProviderCostToman;/);
  assert.doesNotMatch(api, /maximumProviderCostToman > acceptedProviderCostToman/);
  assert.match(api, /provider_max_cost_toman: maximumProviderCostToman/);
  assert.match(api, /armex_settle_zharf_video_job/);
  assert.match(api, /billing_review/);
});

test("Zharf quotes use live catalog pricing and add exactly 10,000 toman", () => {
  assert.match(api, /ceilDecimalProduct/);
  assert.doesNotMatch(api, /const ceilDecimalProduct\s*=/);
  assert.ok(catalogModule.includes("VIDEO_MARKUP_TOMAN = 10_000"));
  assert.ok(catalogModule.includes("include_unavailable=true"));
  assert.match(catalogModule, /attempts = 3/);
  assert.match(catalogModule, /response.status !== 429/);
  assert.match(catalogModule, /httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429/);
  assert.match(catalogModule, /300 \* \(attempt \+ 1\)/);
  assert.match(api, /Zharf video live catalog preflight unavailable/);
  assert.ok(catalogModule.includes("prices_valid_until"));
  assert.ok(catalogModule.includes("media_price_by_duration"));
  assert.ok(catalogModule.includes("pricing?.media_unit"));
  assert.ok(catalogModule.includes("ceilDecimalProduct"));
  assert.ok(api.includes("fetchZharfVideoCatalog"));
  assert.ok(api.includes("findAvailableVideoModel"));
  assert.ok(api.includes("providerCost = price"));
  assert.ok(api.includes("price_toman: providerCost + MARKUP_TOMAN"));
  assert.ok(api.includes("provider_cost_exceeds_accepted_quote"));
  assert.match(api, /const exceedsAcceptedQuote = estimatedProviderCostToman > acceptedProviderCostToman;/);
  assert.doesNotMatch(api, /maximumProviderCostToman > acceptedProviderCostToman/);
  assert.ok(api.includes('method: "DELETE"'));
  assert.ok(!api.includes("armex_increase_zharf_video_reservation"));
  assert.ok(api.includes("provider_cost_toman: providerCost"));
  assert.ok(!api.includes("T2V_PROVIDER_PRICES_TOMAN"));
  assert.ok(!api.includes("ZHARF_PRICE_SNAPSHOT_DATE"));
});

test("Zharf accepts omitted optional aspect ratio and resolution when the live model does not declare them", () => {
  assert.match(api, /!Number\.isInteger\(duration\) \|\| duration <= 0/);
  assert.match(catalogModule, /durationBoundsForModel/);
  assert.match(api, /aspectRatio \|\| "provider_default"/);
  assert.match(api, /\.\.\.\(aspectRatio \? \{ aspect_ratio: aspectRatio \} : \{\}\)/);
  assert.match(api, /\.\.\.\(resolution \? \{ resolution \} : \{\}\)/);
});
test("Zharf refunds explicit internal_error 500 rejections but keeps ambiguous transport and other 5xx outcomes reserved", () => {
  assert.match(api, /definitiveInternalRejection/);
  assert.match(api, /response\.status === 500/);
  assert.match(api, /String\(providerError\.code \|\| ""\)\.toLowerCase\(\) === "internal_error"/);
  assert.match(api, /!safeJobId\(provider\?\.id\)/);
  assert.match(api, /definitiveInternalRejection/);
  assert.match(api, /submission_transport_unknown/);
  assert.match(api, /provider_http_/);
});

test("Zharf 4xx responses preserve safe provider error codes and explain paid-only rejection", () => {
  assert.match(api, /providerErrorDetails/);
  assert.match(api, /provider_rejected_/);
  assert.match(api, /paidOnly/);
  assert.match(api, /providerMessage/);
  assert.match(api, /providerCreditCode === "key_spend_limit"/);
  assert.match(api, /اعتبار قابل‌مصرف حساب ژرف کافی نیست/);
  assert.match(api, /سقف خرج کلید API ژرف کافی نیست/);
});


test("Zharf V2V exposes every live provider-declared edit model and rejects text-only Seedance 2.6 as V2V", () => {
  const activeV2V = catalogModule.slice(catalogModule.indexOf("export const V2V_MODEL_IDS"), catalogModule.indexOf("export const HISTORICAL_V2V_MODEL_IDS"));
  for (const id of ["gemini-omni-flash-1-1-video-edit", "seedance-2-5-video-edit", "grok-imagine-video-edit", "flux-video-edit"]) {
    assert.match(activeV2V, new RegExp(id));
  }
  assert.match(catalogModule, /"gemini-omni-flash-1-1-video-edit": \{ min: null, max: 10 \}/);
  assert.match(catalogModule, /"seedance-2-5-video-edit": \{ min: 4, max: 30 \}/);
  assert.doesNotMatch(catalogModule.slice(catalogModule.indexOf("export const ALLOWED_VIDEO_MODELS"), catalogModule.indexOf("export const objectRecord")), /seedance-2-6-edit-video-basic/);
  assert.match(catalogModule, /"grok-imagine-video-edit": \{ min: null, max: 8 \}/);
  assert.ok(catalogModule.includes('"flux-video-edit": { min: null, max: 15 }'));
  assert.match(api, /buildV2VProviderPayload\(/);
  assert.match(api, /input_video_path/);
  assert.match(api, /validateVideoSelection\(found/);
  assert.match(api, /createSignedUploadUrl/);
  assert.match(api, /resolution/);
  assert.match(api, /modelSupportsAudio/);
  assert.ok(api.includes('require_audio: isV2V && Object.prototype.hasOwnProperty.call(params, "audio")'));
  assert.ok(api.includes('...(modelSupportsAudio ? { audio } : {})'));
  assert.match(index, /zharf_video_upload/);
  assert.match(index, /zharf_video_delete_upload/);
});


test("V2V sends the user prompt unchanged and uses a separate payload contract per model", () => {
  assert.match(api, /const providerPrompt = prompt;/);
  assert.match(api, /buildV2VProviderPayload\(/);
  assert.doesNotMatch(api, /buildV2VProviderPrompt|MOTION REQUIREMENT|wheel rotation and motion blur/);
  assert.ok(catalogModule.includes('modelId !== "grok-imagine-video-edit"'));
  assert.match(catalogModule, /video: videoUrl/);
  assert.match(catalogModule, /video_url: videoUrl/);
  assert.match(catalogModule, /Gemini, Seedance and FLUX declare the source field as "video"/);
  assert.match(catalogModule, /providerResolutionPayload\(modelId, resolution, "v2v"\)/);
  assert.match(api, /includeAudio: modelSupportsAudio && model !== "flux-video-edit"/);
});

test("Zharf reconciliation includes stale submitting jobs and matches older requests one-to-one", () => {
  assert.match(api, /\.in\("status", \["submitting", "submission_unknown"\]\)/);
  assert.match(api, /const windowMs = 30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(api, /generationNearest/);
  assert.match(api, /remainingGenerations\.delete\(nearest\.candidate\)/);
  assert.match(api, /record\(root\?\.data\)/);
});


test("Zharf submission failures log correlated allow-listed provider diagnostics without secrets or prompts", () => {
  const diagnostics = api.slice(api.indexOf("const providerSubmissionDiagnostics"), api.indexOf("async function markSubmissionUnknown"));
  assert.match(diagnostics, /localJobId, idempotencyKey: localJobId/);
  assert.match(diagnostics, /httpStatus: response\.status/);
  assert.match(diagnostics, /providerRequestId/);
  assert.match(diagnostics, /responseKeys/);
  assert.match(diagnostics, /dataKeys/);
  assert.match(diagnostics, /providerIdPresent/);
  assert.doesNotMatch(diagnostics, /prompt\\s*:|Authorization|signedUrl|ZHARF_API_KEY/);
  assert.match(api, /outcome: duplicateProviderId \? "provider_id_collision" : "database_persistence_failed"/);
  assert.match(api, /outcome: "accepted_without_valid_provider_id"/);
});

test("Zharf ambiguous submissions persist submission_unknown through a guarded database fallback", () => {
  const helper = api.slice(api.indexOf("async function markSubmissionUnknown"), api.indexOf("const terminalStatus"));
  assert.match(helper, /armex_mark_zharf_video_submission/);
  assert.match(helper, /\.in\("status", \["submitting", "submission_unknown"\]\)/);
  assert.match(helper, /\.update\(\{ status: "submission_unknown", error_code: errorCode/);
  assert.match(api, /await markSubmissionUnknown\(db, localJobId, "provider_http_" \+ response\.status\)/);
  assert.match(api, /await markSubmissionUnknown\(db, localJobId, "provider_response_unverified"\)/);
  assert.match(api, /await markSubmissionUnknown\(db, localJobId, "submission_transport_unknown"\)/);
  assert.match(api, /await markSubmissionUnknown\(db, localJobId, duplicateProviderId \? "provider_job_id_conflict" : "provider_job_persistence_failed"\)/);
});


test("Zharf T2V has a dedicated provider-generation progress panel below Generate and a bounded inline player", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  const reveal = await readFile(new URL("../modules/video/zharf-download-reveal.js", import.meta.url), "utf8");
  const generate = html.indexOf('id="zharf-t2v-generate"');
  const progress = html.indexOf('id="zharf-t2v-progress"');
  const output = html.indexOf('id="zharf-t2v-output"');
  assert.ok(generate >= 0 && progress > generate && output > progress);
  assert.match(html, /zharf-video-output-player[^}]*max-height:min\(52vh,360px\)/);
  assert.match(studios, /const renderGenerationProgress =/);
  assert.match(html, /data-zharf-progress-track/);
  assert.doesNotMatch(html, /zharf-progress-steps/);
  assert.match(studios, /در حال تولید ویدئو/);
  assert.match(studios, /job\.progress_percent/);
  assert.match(studios, /renderGenerationProgress\(config, job\.progress_stage, job\.status/);
  assert.match(reveal, /zharf-video-output-player/);
});


test("catalog-supported T2V models send the selected resolution except fixed-resolution LongCat", () => {
  assert.match(catalogModule, /"wan-3-0-text-to-video": \{ min: 2, max: 30 \}/);
  assert.match(api, /validateVideoSelection\(found/);
  assert.match(catalogModule, /selectionRequired = key === "audio" \? required : required \|\| options\.length > 0/);
  assert.match(api, /providerResolutionPayload\(model, resolution, isT2V \? "t2v" : "i2v"\)/);
  assert.match(catalogModule, /"longcat-distilled-text-to-video": \{ fixed_resolution: "720p", omit_resolution_parameter: true \}/);
  assert.match(catalogModule, /providerResolutionPayload/);
  assert.match(catalogModule, /providerResolutionPayload\(modelId, resolution, "v2v"\)/);
  assert.match(api, /providerCostForModel\(model, pricing \|\| \{\}, duration, resolution\)/);
});


test("Zharf live quotes expose and display only the final LOKAL price", async () => {
  const pricing = await readFile(new URL("../functions/api/video-pricing.js", import.meta.url), "utf8");
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  const v2v = await readFile(new URL("../modules/video/zharf-v2v-studio.js", import.meta.url), "utf8");
  assert.match(pricing, /buildPublicVideoCatalog/);
  assert.match(catalogModule, /price_toman: providerCost \+ VIDEO_MARKUP_TOMAN/);
  assert.doesNotMatch(pricing, /provider_cost_toman:|markup_toman:/);
  assert.match(studios, /قیمت نهایی LOKAL:/);
  assert.doesNotMatch(studios, /برآورد هزینهٔ ژرف|سهم LOKAL|سقف هزینهٔ ژرف فقط پس از پذیرش درخواست|برداشت اضافه انجام نمی‌شود|رزرو \+format/);
  assert.match(v2v, /قیمت نهایی · /);
  assert.doesNotMatch(v2v, /مبلغ رزروشدهٔ LOKAL|رزرو \+format|اعتبار کاتالوگ تا/);
});

test("Zharf polling keeps generation stages distinct without showing provider or reservation prices", async () => {
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  const activeLease = api.slice(api.indexOf("if (local.worker_lease_until"), api.indexOf('if (local.status === "billing_review"'));
  assert.match(activeLease, /provider_estimated_cost_toman/);
  assert.match(activeLease, /provider_max_cost_toman/);
  assert.match(activeLease, /reserved_toman/);
  assert.doesNotMatch(studios, /سقف اعلامی ژرف|برآورد ژرف:|رزرو LOKAL:/);
  assert.match(studios, /provider_ready/);
  assert.match(studios, /در حال دانلود ویدئو/);
  assert.match(studios, /در حال ذخیره ویدئو/);
  assert.match(studios, /در حال نهایی‌سازی هزینه/);
  assert.doesNotMatch(studios, /تا تأیید لغو، رزرو آزاد نخواهد شد/);
});


test("Zharf live duration pricing reads per-clip arrays instead of reusing the base job price", () => {
  assert.match(catalogModule, /Array\.isArray\(durationPrices\)/);
  assert.match(catalogModule, /Number\(item\?\.seconds \?\? item\?\.duration_seconds \?\? item\?\.duration_sec\) === duration/);
  assert.match(catalogModule, /row\.per_clip_zharf/);
  assert.match(pricingEndpoint, /buildPublicVideoCatalog/);
  assert.match(catalogModule, /providerCostForModel/);
  assert.match(api, /providerCostForModel\(model, pricing \|\| \{\}, duration, resolution\)/);
});

test("I2V and V2V duration bounds are read from the canonical model contracts", () => {
  assert.match(catalogModule, /"kling-v4-flash-image-to-video": \{ min: 3, max: 20 \}/);
  assert.match(catalogModule, /"seedance-2-5-flash-image-to-video-basic": \{ min: 4, max: 30 \}/);
  assert.match(catalogModule, /"minimax-h3-hyper-image-to-video": \{ min: 4, max: 15 \}/);
  assert.match(api, /validateVideoSelection\(found/);
});


test("Zharf T2V reopening restores the active job model and settings without submitting a new generation", async () => {
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  const recent = api.slice(api.indexOf('if (action === "zharf_video_recent")'), api.indexOf('if (action === "zharf_video_active")'));
  assert.match(recent, /duration_seconds: Number\.isFinite\(Number\(params\.duration_seconds\)\)/);
  assert.match(recent, /aspect_ratio: typeof params\.aspect_ratio === "string"/);
  assert.match(recent, /resolution: typeof params\.resolution === "string"/);
  assert.match(studios, /selectionKey\(userId, type\)/);
  assert.match(studios, /restoreSelection\(session\.user\.id, type\)/);
  assert.match(studios, /modelSelect\.value = latestActive\.model/);
  assert.match(studios, /latestActive\.duration_seconds/);
  assert.match(studios, /latestActive\.aspect_ratio/);
  assert.match(studios, /latestActive\.resolution/);
  assert.match(studios, /تولید جدیدی آغاز نشده است/);
  const openStudio = studios.slice(studios.indexOf("const openStudio ="), studios.indexOf('window.addEventListener("lokal:open-zharf-video-studio"'));
  assert.match(openStudio, /void poll\(config, latestActive\.id, session, "t2v", latestActive\.created_at\)/);
  assert.doesNotMatch(openStudio, /submit\(/);
});


test("T2V studio reopening surfaces expired and failed jobs with ledger-confirmed refunds", async () => {
  const recent = api.slice(api.indexOf('if (action === "zharf_video_recent")'), api.indexOf('if (action === "zharf_video_active")'));
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  assert.match(recent, /zharf_video_refund:/);
  assert.match(recent, /refund_confirmed:/);
  assert.match(recent, /reserved_toman/);
  assert.match(recent, /provider_cost_zharf,final_cost_toman/);
  assert.match(recent, /const fields = "id,request_id,provider_job_id,model,prompt,status,created_at,parameters,error_code,reserved_toman,provider_cost_zharf,final_cost_toman,output_storage_path,output_mime_type"/);
  assert.match(recent, /\.select\(fields\)/);
  assert.match(studios, /const latestTerminal = t2vRecentJobs\.find/);
  assert.doesNotMatch(studios, /terminalSelect\.value = latestTerminal\.model/);
  assert.match(studios, /latestTerminal\.refund_confirmed === true/);
  assert.match(studios, /outcomeNoticeKey/);
  assert.match(studios, /hasSeenOutcome\(session\.user\.id, latestTerminal\.id\)/);
  assert.match(studios, /markOutcomeSeen\(session\.user\.id, latestTerminal\.id\)/);
  assert.match(studios, /Old ambiguous submissions are retained as a safety guard/);
  assert.match(studios, /setStatus\(config, ""\)/);
  assert.doesNotMatch(studios, /ambiguousMessage/);
});


test("Zharf exposes the accepted provider estimate and clearly separates rejected cost ceilings", async () => {
  const studios = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  assert.match(api, /provider_max_cost_zharf: providerMaxCostZharf/);
  assert.match(api, /provider_max_cost_toman: providerMaxCostToman/);
  assert.ok(api.includes(String.raw`/up to\s+([0-9]+(?:\.[0-9]+)?)\s+ZHARF/i`));
  assert.match(api, /provider_estimated_cost_toman: local\.provider_estimated_cost_zharf/);
  assert.match(studios, /تخمین تأییدشده ژرف/);
  assert.match(studios, /سقف اعلام‌شده ژرف/);
  assert.match(studios, /هزینه نهایی ثبت‌شده/);
  assert.match(studios, /این مبلغ هزینه نهایی نیست/);
  assert.match(studios, /renderProviderCost\(config, job\)/);
  assert.match(studios, /renderProviderRejectionCeiling\(config, responsePayload\)/);
});


test("Zharf checks the exact API key's available balance before reserving customer credits or submitting a video", () => {
  assert.match(api, /providerRequest\(apiKey, "\/balance"/);
  assert.match(api, /providerBalanceCoversToman\(availableZharf, providerCost\)/);
  assert.match(api, /digits \* 1000n >= BigInt\(requiredToman\)/);
  assert.match(api, /zharf_provider_balance_insufficient/);
  assert.match(api, /اعتبار قابل‌مصرف حساب یا سقف خرج کلید ژرف/);
  const preflightStart = api.indexOf('providerRequest(apiKey, "/balance"');
  const reserveStart = api.indexOf("armex_reserve_zharf_video_job");
  const providerPostStart = api.indexOf('providerRequest(apiKey, "/video/generations"');
  assert.ok(preflightStart >= 0 && preflightStart < reserveStart, "balance preflight must precede wallet reservation");
  assert.ok(reserveStart < providerPostStart, "wallet reservation must still precede provider submission");
  const balanceGuard = api.slice(api.indexOf("const providerBalanceSufficient"), api.indexOf("let reserveToman"));
  assert.doesNotMatch(balanceGuard, /armex_reserve_zharf_video_job|method: "POST"/);
  const balancePreflight = api.slice(api.indexOf("let balancePayload"), api.indexOf("let reserveToman"));
  assert.ok(balancePreflight.split('if (isV2V) await removeInputVideo').length - 1 >= 4,
    "V2V temporary uploads must be removed on every balance preflight rejection path");
});


test("FLUX Video Edit accepts the provider's documented missing params object while keeping pricing mandatory", () => {
  assert.match(catalogModule, /"flux-video-edit": \{ omit_resolution_parameter: true, allow_missing_params: true/);
  assert.match(catalogModule, /contract\?\.allow_missing_params !== true/);
  assert.match(catalogModule, /if \(\(!objectRecord\(row\.params\) && contract\?\.allow_missing_params !== true\)/);
});

test("V2V status polling preserves the accepted-quote rejection reason when refunding", () => {
  const terminal = api.slice(api.indexOf('if (terminalStatus(status) && status !== "succeeded")'), api.indexOf('await db.from("armex_zharf_video_jobs").update({ status: "processing"'));
  assert.match(terminal, /const terminalCode = local\.error_code === "provider_cost_exceeds_accepted_quote"/);
  assert.match(terminal, /refundJob\(db, jobId, terminal as "failed" \| "canceled" \| "expired", terminalCode\)/);
  assert.match(terminal, /refunded: true, error_code: terminalCode/);
});

test("active Grok and FLUX V2V models apply the 1.8x supplier-estimate safety factor before the standard margin", () => {
  assert.match(catalogModule, /model === "flux-video-edit" \|\|[\s\S]*model === "grok-imagine-video-edit"/);
  assert.doesNotMatch(catalogModule.slice(catalogModule.indexOf("export const providerCostForModel"), catalogModule.indexOf("export const catalogFreshness")), /gemini-omni-flash-1-1-video-edit/);
  assert.match(catalogModule, /ceilDecimalProduct\(baseCost, 18, 10\)/);
  assert.match(catalogModule, /VIDEO_MARKUP_TOMAN = 10_000/);
  assert.match(api, /provider_cost_exceeds_accepted_quote/);
  assert.match(api, /estimatedProviderCostToman > acceptedProviderCostToman/);
});


test("V2V processing uses an indeterminate activity bar instead of synthetic progress percentages", async () => {
  const v2v = await readFile(new URL("../modules/video/zharf-v2v-studio.js", import.meta.url), "utf8");
  assert.match(v2v, /lokal-v2v-indeterminate/);
  assert.match(v2v, /is-progress-active/);
  assert.match(v2v, /preview\.classList\.toggle\("is-indeterminate", !hasRealProgress\)/);
  assert.match(v2v, /else preview\.style\.removeProperty\("--video-reveal"\)/);
  assert.doesNotMatch(v2v, /provider_processing:22/);
});

test("V2V forwards the user's original instruction without model-specific hardcoded task prompts", () => {
  assert.match(api, /const providerPrompt = prompt;/);
  assert.match(api, /p_prompt: prompt/);
  assert.match(api, /modelId: model, prompt: providerPrompt, videoUrl, resolution, audio/);
  assert.equal(api.includes("buildV2VProviderPrompt"), false);
});

test("V2V provider terminal failures persist sanitized diagnostic messages and return them to the UI", async () => {
  const worker = await readFile(new URL("../supabase/functions/zharf-video-worker/index.ts", import.meta.url), "utf8");
  const v2v = await readFile(new URL("../modules/video/zharf-v2v-studio.js", import.meta.url), "utf8");
  assert.match(worker, /safeProviderMessage/);
  assert.match(worker, /_lokal_provider_error_message/);
  assert.match(api, /_lokal_provider_error_message/);
  assert.match(api, /error_message: typeof params\._lokal_provider_error_message/);
  assert.match(v2v, /جزئیات ژرف/);
});
