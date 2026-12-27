import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const editor = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");
const chat = await readFile(new URL("../modules/chat/chat.js", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/armex-api/image-edit-api.ts", import.meta.url), "utf8");

test("dedicated Image Editor accepts up to three images in one selection", () => {
  assert.match(editor, /id="ie-file"[^>]*multiple/);
  assert.match(editor, /files\.length > 3/);
  assert.match(editor, /for \(let index = 0; index < selectedFiles.length; index\+\+\)/);
});

test("selected source images can be removed individually and final output download remains available", () => {
  assert.match(editor, /className = "ie-remove-source"/);
  assert.match(editor, /selectedFiles\.splice\(index, 1\)/);
  assert.match(editor, /aria-label", "حذف تصویر شماره "/);
  assert.match(editor, /id="ie-download"[^>]*>دانلود تصویر نهایی/);
  assert.match(editor, /localUrls\.forEach\(\(url\) => window\.setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 60000\)\)/);
});

test("dedicated Image Editor uploads raw reference bytes directly to the authenticated Edge Function", () => {
  assert.match(editor, /action: "chat_media_upload"/);
  assert.match(editor, /const callImageUploadApi = async/);
  assert.match(editor, /apiBaseUrl.*functions\/v1\/armex-api/s);
  assert.match(editor, /callImageUploadApi\(\s*session, "\?" \+ params\.toString\(\), file,/);
  assert.match(editor, /uploaded\.attachment\.status !== "ready"/);
  assert.doesNotMatch(editor, /uploadToSignedUrl|create_media_upload|complete_media_upload/);
  assert.match(editor, /action: "zharf_image_edit"/);
  assert.match(editor, /conversation_id: conversationId, attachment_ids:/);
  assert.match(chat, /action:"zharf_image_edit",model:"muse-image-edit"/);
  assert.match(chat, /conversation_id:conversationId,attachment_ids:/);
  assert.doesNotMatch(editor, /IMAGE_EDIT_QUEUE_ROLLED_OUT|IMAGE_EDIT_WORKER_READY/);
});

test("Image Editor preserves original image bytes and enforces the server's 20 MB image limit", () => {
  assert.match(editor, /file\.size > 20 \* 1024 \* 1024/);
  assert.match(editor, /body: file/);
  assert.doesNotMatch(editor, /prepareImage|canvas\.toBlob|toDataURL|base64/);
});

test("the shared image edit API accepts one to three secure attachments and enqueues the existing multi-image worker job", () => {
  assert.match(api, /attachmentIds\.length > 3/);
  assert.match(api, /armex_enqueue_image_edit_multi/);
  assert.match(api, /p_input_storage_paths: paths/);
});

test("multi-image edits are independent by default and combine only after explicit user intent", async () => {
  const worker = await readFile(new URL("../supabase/functions/image-edit-worker/index.ts", import.meta.url), "utf8");
  assert.match(worker, /processingMode === "COMPOSITE"/);
  assert.match(worker, /callFlux\(db, accountId, apiToken, prompt, \[reference\], id \+ ":flux-" \+ \(i \+ 1\) \+ ":" \+ workerId\)/);
  assert.match(worker, /callFlux\(db, accountId, apiToken, prompt, references, id \+ ":flux-composite:" \+ workerId\)/);
  assert.match(worker, /armex_complete_image_edit_job_multi/);
  assert.match(worker, /referenceImage\(bytes, paths\[i\], file\.type\)/);
  assert.match(worker, /new Blob\(\[new Uint8Array\(images\[i\]\.bytes\)\.buffer\], \{ type: images\[i\]\.mime \}\)/);
  assert.doesNotMatch(worker, /imagescript|Image\.decode|prepareReference/);
  assert.match(worker, /p_output_storage_paths: outputPaths/);
  assert.match(api, /explicitlyRequestsComposition/);
  assert.match(api, /LOKAL_IMAGE_MODE/);
});

test("Image Editor renders and downloads all returned results for a multi-image request", () => {
  assert.match(editor, /currentOutputUrls/);
  assert.match(editor, /Array\.isArray\(job\.image_urls\)/);
  assert.match(editor, /outputs\.forEach\(\(outputUrl, index\)/);
  assert.match(editor, /lokal-ai-edited-image-" \+ \(index \+ 1\)/);
  assert.match(api, /image_urls: validOutputUrls/);
  assert.match(api, /processing_mode: modeMatch/);
});


test("paid Image Editor clears malformed stale request IDs without retrying or submitting a new paid job", () => {
  assert.match(editor, /isValidEditRequestId\(pending\.request_id\)/);
  assert.match(editor, /clearPendingEdit\(session\.user\.id\)/);
  assert.match(editor, /هیچ درخواست تازه‌ای ارسال نشد/);
  assert.match(editor, /شناسه ذخیره‌شده درخواست قبلی معتبر نیست/);
});


test("Image Editor client UUID validator matches the server RFC 4122 UUID layout", () => {
  assert.match(editor, /\[89ab\]\[0-9a-f\]\{3\}-\[0-9a-f\]\{12\}/);
  assert.doesNotMatch(editor, /\[89ab\]\[0-9a-f\]\{12\}/);
});

test("Image Editor validates fresh UUIDs and removes malformed pending markers before they can block another model", () => {
  assert.match(editor, /const createEditRequestId = \(\) =>/);
  assert.match(editor, /cryptoApi\.getRandomValues\(bytes\)/);
  assert.match(editor, /localStorage\.removeItem\(key\)/);
  assert.match(editor, /clearPendingEdit\(session\.user\.id\)/);
  assert.match(editor, /سرور شناسه درخواست قبلی را پیش از ثبت یا رزرو رد کرد/);
  assert.match(editor, /const requestId = createEditRequestId\(\)/);
});


test("Image Editor falls back when randomUUID throws and reports missing secure randomness without submitting", () => {
  assert.match(editor, /try \{\s*if \(typeof cryptoApi\?\.randomUUID === "function"\) value = cryptoApi\.randomUUID\(\);\s*\} catch/);
  assert.match(editor, /typeof cryptoApi\?\.getRandomValues !== "function"/);
  assert.match(editor, /cryptoApi\.getRandomValues\(bytes\)/);
  assert.match(editor, /هیچ درخواستی ارسال نشد/);
});

test("ambiguous Zharf video submissions do not display a generation animation or start automatic polling", async () => {
  const video = await readFile(new URL("../modules/video/zharf-video-studios.js", import.meta.url), "utf8");
  assert.match(video, /const awaitingProviderConfirmation = status === "submission_unknown" \|\| status === "submitting"/);
  assert.match(video, /if \(progress\) progress\.hidden = true/);
  const ambiguousBranch = video.slice(video.indexOf('if (latestPending && ["submitting", "submission_unknown"].includes(latestPending.status))'), video.indexOf("} else if (latestPending?.id)"));
  const confirmedCheck = ambiguousBranch.indexOf("if (latestAmbiguous.provider_job_confirmed === true)");
  const unconfirmedBranch = ambiguousBranch.slice(ambiguousBranch.indexOf("} else {", confirmedCheck));
  assert.doesNotMatch(unconfirmedBranch, /void poll\(/);
  assert.match(ambiguousBranch, /latestAmbiguous\.provider_job_confirmed === true/);
});

test("paid Zharf Image Editor server accepts the standard RFC 4122 UUID layout", async () => {
  const zharfEditApi = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");
  assert.match(zharfEditApi, /\[89ab\]\[0-9a-f\]\{3\}-\[0-9a-f\]\{12\}/i);
  assert.doesNotMatch(zharfEditApi, /\[89ab\]\[0-9a-f\]\{12\}/i);
});


test("paid Zharf Image Editor uses live catalog tariffs and reserves the same quote plus the fixed 5,000 toman margin", async () => {
  const zharfEditApi = await readFile(new URL("../supabase/functions/armex-api/zharf-image-edit-api.ts", import.meta.url), "utf8");
  const editor = await readFile(new URL("../modules/image-editor/image-editor.js", import.meta.url), "utf8");
  assert.match(zharfEditApi, /BASE \+ "\/models"/);
  assert.match(zharfEditApi, /const providerZharf = config\.quality \? Number\(selectedTier\?\.zharf\) : Number\(pricing\.per_unit\)/);
  assert.match(zharfEditApi, /const inputImageZharf = Number\(pricing\.input_image \?\? 0\)/);
  assert.match(zharfEditApi, /const inputImagesIncluded = Number\(pricing\.input_images_included \?\? 0\)/);
  assert.match(zharfEditApi, /ceilToman\(providerCostZharf\) \+ 5000/);
  assert.match(zharfEditApi, /expectedPriceToman !== finalToman/);
  assert.match(editor, /action: "zharf_image_edit_quote"/);
  assert.match(editor, /liveEditQuote = Number\(quote\.price_toman\)/);
  assert.match(editor, /expected_price_toman: liveEditQuote/);
  assert.doesNotMatch(editor, /۱۰٬۰۴۳ تومان|۱۵٬۸۳۰ تومان|۱۲٬۵۶۶ تومان|۱۵٬۰۸۵ تومان|۲۰٬۱۲۸ تومان/);
});
