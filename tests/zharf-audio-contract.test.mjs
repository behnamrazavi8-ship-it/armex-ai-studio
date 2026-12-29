import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile("supabase/functions/armex-api/zharf-audio-api.ts", "utf8");
const dispatcher = await readFile("supabase/functions/armex-api/index.ts", "utf8");
const migration = await readFile("supabase/migrations/20261213071436_lokal_zharf_audio_studio.sql", "utf8");
const diagnosticMigration = await readFile("supabase/migrations/20261219171249_lokal_zharf_audio_failure_details.sql", "utf8");
const ui = await readFile("modules/audio/sound-studio.js", "utf8");
const publicCatalog = await readFile("functions/api/audio-catalog.js", "utf8");
const html = await readFile("index.html", "utf8");

test("Zharf audio API exposes the four authenticated tasks and keeps provider credentials server-side", () => {
  for (const action of ["zharf_audio_health","zharf_audio_quote","create_zharf_audio","zharf_audio_upload","zharf_audio_status","zharf_audio_history"]) {
    assert.ok(dispatcher.includes(action), "missing route " + action);
  }
  for (const endpoint of ["/audio/speech","/audio/transcriptions","/music/generations"]) assert.ok(api.includes(endpoint));
  assert.match(api, /Deno\.env\.get\("ZHARF_API_KEY"\)/);
  assert.match(api, /createSupabaseContext|userId/);
  assert.match(api, /\.eq\("user_id",\s*userId\)/);
  assert.match(api, /Idempotency-Key/);
  assert.doesNotMatch(ui, /ZHARF_API_KEY|Authorization\s*:/);
  assert.match(ui, /action:"create_zharf_audio"/);
  assert.match(html, /initSoundStudio\(\{supabase,callArmexApi,loadWalletBalance\}\)/);
});

test("audio catalog and server validation agree on STT, TTS, music and sound-effect task boundaries", () => {
  assert.ok(publicCatalog.includes("automatic.?speech"));
  assert.ok(publicCatalog.includes("seed.?audio"));
  assert.ok(publicCatalog.includes("effectModel"));
  assert.ok(publicCatalog.includes("voiceChanger"));
  assert.ok(api.includes("automatic.?speech"));
  assert.ok(api.includes("seed.?audio"));
  assert.ok(api.includes("effectModel"));
  assert.ok(api.includes("voiceChanger"));
  assert.ok(api.includes("!effectModel"));
  assert.doesNotMatch(publicCatalog, /input\\.includes\\("audio"\\)\\s*&&\\s*output\\.includes\\("text"\\)/);
  assert.ok(api.includes("\\bstt\\b"));
  assert.ok(api.includes("parakeet"));
});

test("audio billing and storage are private, idempotent and isolated from video jobs", () => {
  assert.match(migration, /armex_zharf_audio_jobs/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.armex_zharf_audio_jobs from public,anon,authenticated/i);
  assert.match(migration, /grant select,insert,update on public\.armex_zharf_audio_jobs to service_role/i);
  assert.match(migration, /unique\(user_id,request_id\)/i);
  assert.match(migration, /armex_debit_credits/);
  assert.match(migration, /armex_grant_credits/);
  assert.match(migration, /armex_settle_zharf_audio_job/);
  assert.match(migration, /'lokal-zharf-audio','lokal-zharf-audio',false/i);
  assert.match(api, /lokal-zharf-audio/);
  assert.match(api, /provider_usage_unverified/);
  assert.match(api, /safeProviderFailureDetail/);
  assert.match(api, /error_detail:\s*errorDetail/);
  assert.match(api, /providerError:\s*errorDetail/);
  assert.match(api, /lyrics_prompt:\s*body\.lyrics/);
  assert.match(api, /force_instrumental:\s*body\.instrumental/);
  assert.match(api, /duration_seconds:\s*duration/);
  assert.doesNotMatch(api, /prompt: text, text, duration_seconds: duration/);
  assert.doesNotMatch(api, /\binstrumental:\s*body\.instrumental/);
  assert.match(api, /payload\.error_code/);
  assert.match(api, /payload\.error_message/);
  assert.match(diagnosticMigration, /add column if not exists error_detail text/i);
  assert.doesNotMatch(api, /priced\.unit/);
  assert.match(api, /armex_reserve_zharf_audio_job/);
  assert.match(api, /armex_settle_zharf_audio_job/);
  assert.ok(api.includes("/audio/speech"));
  assert.ok(api.includes("/audio/transcriptions"));
  assert.match(api, /url\.origin\s*!==\s*"https:\/\/platform\.zharf\.ai"/);
  assert.match(api, /MARKUP_TOMAN\s*=\s*10_000/);
  assert.match(api, /perUnit !== null && \/char\|character\|text\//);
  assert.match(api, /perThousand \? chars \/ 1000 : chars/);
  assert.match(api, /price_unit/);
  assert.match(api, /per_minute.*per_audio_minute/);
  assert.match(api, /quantity = duration \/ 60/);
  assert.match(api, /track\|piece\|job\|generation\|request/);
  assert.match(api, /audio_enabled:\s*true/);
  assert.match(api, /provider_key_missing/);
  assert.match(api, /audio_schema_missing/);
  assert.match(api, /audio_storage_missing/);
});

test("audio UI sends authenticated requests and presents generated files or transcripts", () => {
  assert.match(ui, /callApi\(session,"",body\)/);
  assert.match(ui, /uploadToSignedUrl/);
  assert.match(ui, /audio\.controls=true/);
  assert.match(ui, /navigator\.clipboard/);
  assert.match(ui, /zharf_audio_history/);
  assert.match(ui, /zharf_audio_status/);
  assert.match(ui, /row\.error_detail/);
  assert.match(ui, /job\.error_detail/);
  assert.match(ui, /zharf_audio_health/);
  assert.match(ui, /voice_details/);
  assert.match(ui, /persian_support/);
  assert.match(ui, /sound-tts-language/);
  assert.match(ui, /نسخهٔ جدید سرویس تولید صدا هنوز فعال نشده است/);
});
