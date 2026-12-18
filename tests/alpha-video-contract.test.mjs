import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isPublicIpv4 } from "../supabase/functions/alpha-video-worker/ip-safety.mjs";
import { parsePinnedHttpHeaders } from "../supabase/functions/alpha-video-worker/http-headers.mjs";
import { isTransientOutputDownloadFailure } from "../supabase/functions/alpha-video-worker/retry-policy.mjs";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("authenticated API exposes Alpha video create, status and history actions", async () => {
  const api = await read("supabase/functions/armex-api/index.ts");
  const adapter = await read("supabase/functions/armex-api/alpha-video-api.ts");
  assert.match(api, /handleAlphaVideoApi/);
  assert.match(api, /alpha_video_status/);
  assert.match(api, /alpha_video_history/);
  assert.match(api, /create_alpha_video/);
  assert.doesNotMatch(adapter, /PAYMENT_IRR_PER_CREDIT/);
  assert.match(adapter, /VIDEO_PRICE_TOMAN = 10_000/);
  assert.match(adapter, /const creditCost = \(\): number => VIDEO_PRICE_TOMAN/);
  assert.match(adapter, /price_toman: VIDEO_PRICE_TOMAN/);
  assert.doesNotMatch(adapter, /ALPHA_VIDEO_CREDIT_COST/);
  assert.match(adapter, /armex_create_video_job/);
  assert.match(adapter, /\.eq\("user_id", userId\)/);
});

test("worker never retries an ambiguous Alpha create request", async () => {
  const worker = await read("supabase/functions/alpha-video-worker/index.ts");
  assert.match(worker, /video-wan22/);
  assert.match(worker, /\/generations/);
  assert.match(worker, /submission_unknown/);
  assert.match(worker, /armex_video_submission_unknown/);
  assert.match(worker, /let postAttempted = false/);
  assert.match(worker, /if \(!postAttempted\)[\s\S]*?markFailed\(db, jobId, "input_signing_failed"\)/);
  assert.match(worker, /Once POST starts[\s\S]*?armex_video_submission_unknown/);
  const transfer = await read("supabase/functions/alpha-video-worker/output-transfer.mjs");
  assert.match(worker, /MAX_OUTPUT_BYTES/);
  assert.match(transfer, /ftyp/);
  assert.match(worker, /lokal-chat-media/);
  assert.match(worker, /finalization_unknown/);
  assert.match(worker, /armex_video_generations/);
  assert.match(worker, /reconciled\?\.status === "completed"/);
  assert.match(worker, /if \(finishAttempted\)/);
  assert.match(worker, /parseOutputHosts/);
  assert.match(worker, /required\("ALPHA_OUTPUT_HOSTS"\)/);
  assert.match(transfer, /allowedHosts\.has\(host\)/);
  assert.match(worker, /fetchProviderOutput/);
  assert.match(transfer, /safeOutputUrl\(next\.toString\(\), allowedHosts\)/);
  assert.match(transfer, /isIpLiteral/);
  assert.match(worker, /fetchPinnedHttps/);
  assert.match(transfer, /download\.status !== 200/);
  assert.match(transfer, /video_mp4_signature_invalid/);
  const pinned = await read("supabase/functions/alpha-video-worker/pinned-http.ts");
  assert.match(pinned, /Deno\.resolveDns\(host, "A"\)/);
  assert.doesNotMatch(pinned, /Deno\.resolveDns\(host, "AAAA"\)/);
  assert.match(pinned, /Deno\.resolveDns\(host, "A"\)/);
  assert.match(pinned, /isPublicIpv4/);
  assert.match(pinned, /provider_output_dns_not_public_ipv4/);
  assert.match(pinned, /Deno\.connect\(\{ hostname: ip, port: 443, transport: "tcp" \}\)/);
  assert.match(pinned, /Deno\.startTls\(tcp, \{ hostname: host, alpnProtocols: \["http\/1\.1"\] \}\)/);
  assert.match(pinned, /provider_output_dns_timeout/);
  assert.match(pinned, /provider_output_connect_timeout/);
  assert.match(pinned, /provider_output_tls_timeout/);
  assert.match(pinned, /8000/);
  assert.match(pinned, /10000/);
  assert.match(pinned, /provider_output_peer_ip_mismatch/);
  assert.match(pinned, /remoteAddr/);
  assert.match(pinned, /contentLength === 0/);
  assert.match(pinned, /Accept-Encoding: identity/);
  const headers = await read("supabase/functions/alpha-video-worker/http-headers.mjs");
  assert.match(headers, /pinned_http_transfer_encoding_unsupported/);
  assert.match(pinned, /pinned_http_body_length_mismatch/);
  assert.doesNotMatch(worker, /fetch\(url, \{ redirect: "manual" \}\)/);
});


test("Alpha output download retries are bounded and exclude terminal/security failures", async () => {
  for (const code of [
    "output_download_http_408",
    "output_download_http_425",
    "output_download_http_429",
    "output_download_http_500",
    "output_download_http_503",
    "provider_output_dns_resolution_failed",
    "provider_output_connect_timeout",
    "provider_output_tls_timeout",
    "provider_output_transport_read_failed",
    "provider_output_transport_stream_error",
    "pinned_http_headers_incomplete",
    "pinned_http_body_length_mismatch",
  ]) assert.equal(isTransientOutputDownloadFailure(new Error(code)), true, code);

  for (const code of [
    "provider_output_url_rejected",
    "provider_output_dns_not_public_ipv4",
    "provider_output_tls_handshake_failed",
    "provider_output_redirect_limit",
    "video_output_too_large",
    "invalid_video_output_content_type",
    "video_mp4_signature_invalid",
    "output_download_http_403",
    "output_download_http_404",
  ]) assert.equal(isTransientOutputDownloadFailure(new Error(code)), false, code);
});

test("worker delegates transient output failures to a DB-bounded retry RPC, never to provider resubmission", async () => {
  const worker = await read("supabase/functions/alpha-video-worker/index.ts");
  const sql = await read("docs/alpha-video/alpha-video-schema-draft.sql");
  assert.match(worker, /isTransientOutputDownloadFailure/);
  assert.match(worker, /armex_retry_video_download/);
  assert.match(sql, /output_download_attempts integer not null default 0/);
  assert.match(sql, /v_attempt < 3/);
  assert.match(sql, /interval '5 seconds'/);
  assert.match(sql, /interval '15 seconds'/);
  assert.match(sql, /armex_retry_video_download/);
  assert.match(sql, /return 'retry_scheduled'/);
  assert.match(sql, /return 'failed'/);
  assert.match(sql, /alpha_video_refund:/);
  assert.match(sql, /grant execute on function public\.armex_retry_video_download\(uuid,uuid,text\) to service_role/);
  assert.match(worker, /Once POST starts[\s\S]*?Never retry automatically/);
});

test("schema draft reserves credits atomically and protects user-owned jobs", async () => {
  const sql = await read("docs/alpha-video/alpha-video-schema-draft.sql");
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all on public\.armex_video_generations from anon, authenticated/i);
  assert.match(sql, /armex_debit_credits/);
  assert.match(sql, /armex_grant_credits/);
  assert.match(sql, /unique \(user_id, request_id\)/i);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /conversation_id=p_conversation_id/);
  assert.match(sql, /armex_finish_video_job/);
  assert.match(sql, /p_storage_path is null or p_size_bytes is null or p_sha256 is null/i);
  assert.match(sql, /if p_worker_id is null then/i);
  assert.match(sql, /and locked_by=p_worker_id/i);
  assert.match(sql, /update public\.armex_chat_attachments[\s\S]*?set message_id=v_message/);
  assert.match(sql, /get diagnostics v_updated = row_count/);
  assert.match(sql, /if v_updated <> 1 then/);
  assert.ok(
    sql.indexOf("v_debited := public.armex_debit_credits") <
      sql.indexOf("insert into public.armex_messages(conversation_id,user_id,role,content,model,request_id)"),
    "credit debit must happen before the user message is inserted"
  );
});

test("Production schema reconciliation is documented and the draft stays service-role only", async () => {
  const docs = await read("docs/alpha-video/README.md");
  const sql = await read("docs/alpha-video/alpha-video-schema-draft.sql");
  assert.ok(docs.includes("20261125150647"));
  assert.ok(docs.includes("20261125150739"));
  assert.ok(docs.includes("not installed as a deployable migration"));
  assert.ok(docs.includes("exact SQL associated with Production versions"));
  const recoveredFixture = await read("tests/fixtures/alpha-video-schema-reference.sql");
  assert.ok(recoveredFixture.includes("TEST FIXTURE ONLY"));
  assert.ok(recoveredFixture.includes("armex_create_video_job"));
  assert.ok(sql.includes("revoke all on function public.armex_create_video_job"));
  assert.ok(sql.includes("grant execute on function public.armex_create_video_job"));
  assert.ok(sql.includes("armex_debit_credits"));
  assert.ok(sql.includes("armex_grant_credits"));
});

test("video studio uses private signed uploads and does not expose provider keys", async () => {
  const ui = await read("index.html");
  const module = await read("modules/video/video-studio.js");
  assert.match(ui, /id="video-form"/);
  assert.match(ui, /id="video-history"/);
  assert.match(module, /create_media_upload/);
  assert.match(module, /reservation\.path/);
  assert.match(module, /reservation\.token/);
  assert.match(module, /uploadToSignedUrl\(reservation\.path, reservation\.token, file/);
  assert.match(module, /contentType: file\.type/);
  assert.match(module, /upsert: false/);
  assert.doesNotMatch(module, /uploadThroughProxy|\/api\/video-image-upload/);
  assert.match(module, /prepareImageForUpload/);
  assert.match(module, /canvas\.toBlob\(resolve, "image\/jpeg", 0\.84\)/);
  assert.match(module, /action: "complete_media_upload"/);
  assert.match(module, /video-image-upload-progress/);
  assert.match(module, /preview\?\.insertAdjacentElement\("afterend", track\)/);
  assert.match(module, /در حال بارگذاری تصویر…/);
  assert.match(module, / · در حال ارسال…/);
  assert.match(module, /در حال ارسال مستقیم تصویر به فضای ذخیره‌سازی امن…/);
  assert.doesNotMatch(module, /ALPHA_API_KEY|provider_api_key/);
  assert.match(module, /complete_media_upload/);
  assert.match(module, /alpha_video_status/);
  assert.match(module, /قیمت نهایی هر ویدئو: ۱۰٬۰۰۰ تومان/);
  assert.doesNotMatch(module, /هزینهٔ موتور Alpha/);
  assert.match(module, /تومان از کیف پول ویدیو رزرو شد/);
  assert.match(module, /request_id: pending\.request_id/);
  assert.match(module, /savePending\(pending\)/);
  assert.doesNotMatch(module, /if \(pending\?\.request_id && !pending\?\.job_id\)/);
  assert.match(module, /Opening the studio may only inspect an existing provider job/);
  assert.match(module, /else if \(pending\?\.request_id && pending\?\.attachment_id\)/);
  assert.match(module, /const result = await submitPending\(session, pending\)/);
  assert.match(ui, /\.video-studio-grid\{grid-template-columns:1fr\}/);
  assert.doesNotMatch(module, /ALPHA_API_KEY|ALPHA_VIDEO_WORKER_SECRET/);
});

test("pinned output transport accepts only globally routable IPv4 addresses", () => {
  for (const address of [
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
  ]) assert.equal(isPublicIpv4(address), true, address);

  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.10.20",
    "172.16.0.1",
    "192.0.0.8",
    "192.0.2.1",
    "192.31.196.1",
    "192.52.193.1",
    "192.175.48.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "01.2.3.4",
    "256.1.1.1",
    "not-an-ip",
  ]) assert.equal(isPublicIpv4(address), false, address);
});

test("pinned HTTP parser rejects ambiguous or malformed response framing", () => {
  const valid = parsePinnedHttpHeaders(
    "HTTP/1.1 200 OK\r\nContent-Length: 12\r\nContent-Type: video/mp4\r\nConnection: close"
  );
  assert.equal(valid.status, 200);
  assert.equal(valid.contentLength, 12);
  assert.equal(valid.headers.get("content-type"), "video/mp4");

  const chunked = parsePinnedHttpHeaders(
    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: video/mp4"
  );
  assert.equal(chunked.chunked, true);
  assert.equal(chunked.contentLength, null);
  assert.throws(
    () => parsePinnedHttpHeaders(
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 12"
    ),
    /pinned_http_ambiguous_body_framing/
  );

  const invalid = [
    "HTTP/1.1 100 Continue",
    "HTTP/1.1 200 OK\r\nContent-Length: 12\r\nContent-Length: 12",
    "HTTP/1.1 200 OK\r\nContent-Length: 12, 12",
    "HTTP/1.1 200 OK\r\nContent-Length: +12",
    "HTTP/1.1 200 OK\r\nContent-Length: 1e3",
    "HTTP/1.1 200 OK\r\nContent-Encoding: gzip",
    "HTTP/1.1 200 OK\r\n Content-Length: 12",
    "HTTP/1.1 200 OK\r\nBad Header: value",
    "HTTP/1.1 200 OK\r\nContent-Length: 9007199254740992",
  ];
  for (const raw of invalid) assert.throws(() => parsePinnedHttpHeaders(raw), undefined, raw);
});


test("Alpha provider request deadline covers response body parsing", async () => {
  const worker = await read("supabase/functions/alpha-video-worker/index.ts");
  const helper = worker.match(/async function providerFetchJson[\s\S]*?\n}\n/);
  assert.ok(helper, "provider JSON helper exists");
  assert.match(helper[0], /setTimeout\(\(\) => controller\.abort\(\), 25000\)/);
  assert.match(helper[0], /await fetch\(BASE \+ path/);
  assert.match(helper[0], /await response\.json\(\)/);
  assert.match(helper[0], /controller\.signal\.aborted/);
  assert.ok(
    helper[0].indexOf("await response.json()") < helper[0].indexOf("clearTimeout(timeout)"),
    "timeout must remain active until response body parsing completes"
  );
  assert.match(worker, /providerFetchJson\("\/generations", apiKey/);
  assert.match(worker, /providerFetchJson\("\/generations\/" \+ encodeURIComponent\(alphaId\), apiKey/);
  assert.match(worker, /providerFetchJson\("\/generations\/" \+ encodeURIComponent\(alphaId\) \+ "\/progress", apiKey/);
});


test("additive Alpha retry migration matches the reconciled Production schema", async () => {
  const migration = await read("supabase/migrations/20261206120000_alpha_video_download_retry.sql");
  assert.match(migration, /add column if not exists output_download_attempts integer not null default 0/i);
  assert.match(migration, /output_download_attempts between 0 and 3/i);
  assert.match(migration, /create or replace function public\.armex_retry_video_download/i);
  assert.match(migration, /where id = p_job_id[\s\S]*?status = 'processing'[\s\S]*?locked_by = p_worker_id/i);
  assert.match(migration, /interval '5 seconds'/);
  assert.match(migration, /interval '15 seconds'/);
  assert.match(migration, /v_attempt < 3/);
  assert.match(migration, /alpha_video_refund:/);
  assert.match(migration, /revoke all on function public\.armex_retry_video_download\(uuid, uuid, text\)[\s\S]*?from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.armex_retry_video_download\(uuid, uuid, text\)[\s\S]*?to service_role/i);
  assert.doesNotMatch(migration, /drop table|truncate|delete from public\.armex_video_generations/i);
});

test("Alpha output download progress is based on actual received bytes and private-storage stage", async () => {
  const worker = await read("supabase/functions/alpha-video-worker/index.ts");
  const transfer = await read("supabase/functions/alpha-video-worker/output-transfer.mjs");
  const api = await read("supabase/functions/armex-api/alpha-video-api.ts");
  const migration = await read("supabase/migrations/20261206230211_lokal_video_download_progress.sql");
  const ui = await read("modules/video/video-studio.js");
  assert.match(worker, /armex_video_update_download_progress/);
  assert.match(worker, /receivedBytes \/ totalBytes/);
  assert.match(worker, /updateDownloadProgress\("downloading"/);
  assert.match(worker, /updateDownloadProgress\(stage/);
  assert.match(transfer, /onProgress/);
  assert.match(transfer, /onStage\("saving"\)/);
  assert.match(transfer, /export async function fetchProviderOutput/);
  assert.match(transfer, /safeOutputUrl\(next\.toString\(\), allowedHosts\)/);
  assert.match(worker, /fetchProviderOutput\(/);
  assert.match(worker, /fetchOutput: \(url: string, hosts: Set<string>\) => fetchProviderOutput\(/);
  assert.match(worker, /return fetchPinnedHttps\(targetUrl, "Bearer " \+ apiKey\)/);
  const pinned = await read("supabase/functions/alpha-video-worker/pinned-http.ts");
  assert.ok(pinned.includes("!/[\\r\\n]/.test(authorization)"));
  assert.match(pinned, /\.\.\.authLine/);
  assert.match(api, /download_stage/);
  assert.match(api, /download_progress_percent/);
  assert.match(migration, /armex_video_update_download_progress/);
  assert.match(migration, /download_stage='complete'/);
  assert.match(ui, /در حال دریافت فایل ویدئو/);
  assert.match(ui, /در حال ذخیرهٔ ویدئو/);
});

test("pressing generate with an existing video job resumes status polling instead of blocking", async () => {
  const ui = await read("modules/video/video-studio.js");
  const pendingGuard = ui.slice(ui.indexOf("if (pending?.job_id)"), ui.indexOf("if (pending && (pending.prompt"));
  assert.match(pendingGuard, /submit\.disabled = true/);
  assert.match(pendingGuard, /void pollJob\(session, pending\.job_id\)/);
  assert.match(pendingGuard, /loadHistory\(session\)/);
  assert.doesNotMatch(pendingGuard, /return\s+setStatus\(/);
  assert.doesNotMatch(pendingGuard, /یک درخواست ویدئو هنوز در حال پیگیری است/);
  assert.doesNotMatch(pendingGuard, /submitPending\(/);
});

test("video studio distinguishes download from storage and recovers a completed job without a playback URL", async () => {
  const ui = await read("modules/video/video-studio.js");
  assert.match(ui, /job\.status === "completed" && !job\.video_url/);
  assert.match(ui, /ویدئو ساخته و ذخیره شد؛ در حال آماده‌سازی پخش/);
  assert.match(ui, /completedWithoutUrlAttempts >= 6/);
  assert.match(ui, /با بازکردن دوباره استودیو، دریافت لینک دوباره امتحان می‌شود/);
  const downloading = ui.indexOf('if (job.download_stage === "downloading")');
  const saving = ui.indexOf('else if (job.download_stage === "saving")');
  const fallback = ui.indexOf('else if (Number.isInteger(job.download_progress_percent))');
  assert.ok(downloading >= 0 && saving > downloading && fallback > saving,
    "saving stage must take precedence over a numeric download percentage");
  assert.match(ui, /دریافت کامل شد و فایل MP4 برای ذخیره به مرورگر تحویل داده شد/);
  assert.match(ui, /دانلود فایل ویدئو روی دستگاه ناموفق بود/);
});

test("Production Alpha video stays fail-closed until scheduler activation", async () => {
  const api = await read("supabase/functions/armex-api/alpha-video-api.ts");
  const worker = await read("supabase/functions/alpha-video-worker/index.ts");
  const createStart = api.indexOf('action === "create_alpha_video"');
  const createEnd = api.indexOf('action === "alpha_video_status"', createStart);
  const createHandler = api.slice(createStart, createEnd);
  assert.match(createHandler, /ALPHA_VIDEO_WORKER_ENABLED/);
  assert.match(createHandler, /ALPHA_VIDEO_WORKER_SECRET/);
  assert.match(createHandler, /ALPHA_OUTPUT_HOSTS/);
  assert.ok(createHandler.indexOf("ALPHA_VIDEO_WORKER_ENABLED") < createHandler.indexOf("armex_create_video_job"));
  assert.match(worker, /ALPHA_VIDEO_WORKER_ENABLED/);
  assert.match(worker, /return new Response\(null, \{ status: 204 \}\)/);
});

test("ambiguous Alpha submissions are recovered by unique read-only matching without resubmitting", async () => {
  const api = await read("supabase/functions/armex-api/alpha-video-api.ts");
  const ui = await read("modules/video/video-studio.js");
  const recoveryStart = api.indexOf('action === "alpha_video_recover"');
  const recoveryEnd = api.indexOf('action === "create_alpha_video"', recoveryStart);
  const recovery = api.slice(recoveryStart, recoveryEnd);
  assert.ok(recoveryStart >= 0 && recoveryEnd > recoveryStart);
  assert.match(recovery, /method: "GET"/);
  assert.match(recovery, /buildReadOnlyMatches\(unknownJobs, generations\)/);
  assert.match(recovery, /match\.assessment !== "likely"/);
  assert.match(recovery, /\.eq\("status", "submission_unknown"\)/);
  assert.match(recovery, /alpha_generation_id: alphaId/);
  assert.match(recovery, /Math\.abs\(Number\(candidate\.delta_seconds\)\) > 180/);
  assert.match(recovery, /Number\(candidate\.prompt_similarity\) < 0\.5/);
  assert.doesNotMatch(recovery, /method: "POST"/);
  const router = await read("supabase/functions/armex-api/index.ts");
  assert.match(router, /"alpha_video_recover"/);
  assert.match(ui, /\?action=alpha_video_recover/);
  assert.match(ui, /job\.status === "submission_unknown"[\s\S]*?continue;/);
});

test("legacy Alpha MP4 content-type failures recover only after provider-ID verification", async () => {
  const worker = await read("supabase/functions/alpha-video-worker/index.ts");
  const start = worker.indexOf("async function recoverUnknownSubmissions");
  const end = worker.indexOf("async function processOne", start);
  assert.ok(start >= 0 && end > start);
  const recovery = worker.slice(start, end);
  assert.match(recovery, /\.eq\("error_code", "invalid_video_output_content_type"\)/);
  assert.match(recovery, /detail\.id !== alphaId/);
  assert.match(recovery, /detail\.model !== "video-wan22"/);
  assert.match(recovery, /\.eq\("alpha_generation_id", alphaId\)/);
  assert.doesNotMatch(recovery, /armex_debit_credits|armex_grant_credits/);
});

test("video generation progress uses a top-down visual reveal instead of the linear bar", async () => {
  const ui = await read("modules/video/video-studio.js");
  const html = await read("index.html");
  assert.match(html, /id="video-progress-visual"/);
  assert.match(html, /id="video-progress-visual-image"/);
  assert.match(html, /video-progress-visual-overlay/);
  assert.match(ui, /--video-reveal/);
  assert.match(ui, /progressBar\.parentElement\.hidden = true/);
  assert.match(html, /\.video-progress-track\[hidden\]\{display:none!important\}/);
  assert.match(html, /video-reveal-down 150s linear forwards/);
  assert.match(html, /@keyframes video-reveal-down/);
  assert.doesNotMatch(html, /\.video-history-card video\.is-square-video\{display:none!important\}/);
  assert.doesNotMatch(ui, /if \(isSquare\) card\.remove\(\)/);
  assert.doesNotMatch(ui, /downloadStartedAt|timePacedReveal|elapsedMs/);
  assert.match(ui, /percent == null \? lastDownloadRevealPercent/);
  assert.match(html, /transition:inset \.12s linear/);
  assert.match(ui, /progressVisual\.classList\.toggle\("is-indeterminate"/);
  assert.match(html, /id="video-output-download-overlay"/);
  assert.match(html, /\.video-output-download-track\{/);
  assert.match(ui, /downloadOutputOverlay\.style\.setProperty\("--download-reveal"/);
});

