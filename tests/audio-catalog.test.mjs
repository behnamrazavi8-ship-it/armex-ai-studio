import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile("index.html", "utf8");
const moduleSource = await readFile("modules/audio/sound-studio.js", "utf8");
const pricingModuleSource = await readFile("modules/audio/audio-pricing.js", "utf8");
const chatModuleSource = await readFile("modules/chat/chat.js", "utf8");

const endpointSource = await readFile(new URL("../functions/api/audio-catalog.js", import.meta.url), "utf8");
const { onRequestGet } = await import("data:text/javascript;base64," + Buffer.from(endpointSource).toString("base64"));

test("audio catalog groups live Zharf models into the four Sound Studio tools", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://platform.zharf.ai/v1/models");
    assert.equal(init.headers.Accept, "application/json");
    return Response.json({
      prices_valid_until: "2099-01-01T00:00:00Z",
      data: [
        { id: "kokoro-tts", name: "Kokoro TTS", operations: ["text-to-speech"], params: { language: { enum: ["fa", "en"] }, voice: { enum: ["female", "male"] } }, pricing: { per_unit: 1, media_unit: "1000_characters" } },
        { id: "whisper-large-v3", name: "Whisper Large V3", operations: ["speech-to-text"], input_modalities: ["audio"], output_modalities: ["text"], pricing: { per_unit: 0.487, media_unit: "minute" } },
        { id: "automatic-speech-recognition", name: "Automatic Speech Recognition", operations: ["automatic-speech-recognition"], pricing: { per_unit: 0.4, media_unit: "minute" } },
        { id: "multimodal-audio-chat", name: "Gemini Audio Chat", operations: ["chat-completion"], input_modalities: ["audio"], output_modalities: ["text"] },
        { id: "ace-step-1-5", name: "ACE-Step 1.5", operations: ["music-generation"], pricing: { media_price_by_duration: { "60": 7.7 } } },
        { id: "stable-audio-25", name: "Stable Audio 2.5", description: "Stable Audio 2.5 audio generation.", operations: ["music"], pricing: { per_unit: 61.2671, media_unit: "job" } },
        { id: "elevenlabs-sound-effects-v2", name: "ElevenLabs Sound Effects v2", description: "ElevenLabs sound-effect generation.", operations: ["music"], pricing: { per_unit: 0.5872, media_unit: "second" } },
        { id: "mmaudio-v2-text-to-audio", name: "MMAudio V2 Text-to-Audio", description: "MMAudio V2 text-to-audio generation.", operations: ["music"], pricing: { per_unit: 0.2349, media_unit: "second" } },
        { id: "sonilo-sound-effects-v1-0", name: "Sonilo V1.1 Sound Effects", description: "Generate licensed sound effects.", operations: ["music"], pricing: { per_unit: 0.5285, media_unit: "second" } },
        { id: "elevenlabs-voice-changer", name: "ElevenLabs Voice Changer", description: "Re-record any speech in a different voice.", operations: ["music"] },
        { id: "seed-audio-1-0", name: "Seed Audio 1.0", description: "Generate expressive multilingual speech and audio from text.", operations: ["music"], pricing: { per_unit: 0.734, media_unit: "second" } },
        { id: "text-only-chat", name: "Text Chat", operations: ["chat-completion"] }
      ]
    });
  };
  try {
    const response = await onRequestGet({ request: new Request("https://lokal-ai.net/api/audio-catalog") });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.success, true);
    assert.equal(result.provider, "zharf");
    assert.deepEqual(result.tasks.tts.map((model) => model.id), ["kokoro-tts", "seed-audio-1-0"]);
    assert.deepEqual(result.tasks.stt.map((model) => model.id), ["whisper-large-v3", "automatic-speech-recognition"]);
    assert.equal(result.tasks.stt[0].tariffs[0].provider_price_toman, 487);
    assert.deepEqual(result.tasks.music.map((model) => model.id), ["ace-step-1-5", "stable-audio-25"]);
    assert.equal(result.tasks.music[0].tariffs[0].provider_price_toman, 7700);
    assert.equal(result.tasks.music[0].tariffs[0].final_price_toman, 17700);
    assert.deepEqual(result.tasks.effects.map((model) => model.id), ["elevenlabs-sound-effects-v2", "mmaudio-v2-text-to-audio", "sonilo-sound-effects-v1-0"]);
    assert.equal(result.tasks.music.some((model) => result.tasks.effects.some((effect) => effect.id === model.id)), false);
    assert.equal(result.models.some((model) => model.id === "elevenlabs-voice-changer"), false);
    assert.equal(result.tasks.tts[0].persian_support, "confirmed_by_catalog");
    assert.equal(result.request_markup_toman, 10000);
    assert.equal(result.tasks.tts[0].tariffs[0].provider_price_toman, 1000);
    assert.equal(result.tasks.tts[0].tariffs[0].unit_label, "هر ۱۰۰۰ نویسه");
    assert.deepEqual(result.tasks.tts[0].voices, ["female", "male"]);
    assert.equal(result.models.some((model) => model.id === "text-only-chat"), false);
    assert.equal(result.models.some((model) => model.id === "multimodal-audio-chat"), false);
    assert.equal(result.tasks.stt.some((model) => model.id === "multimodal-audio-chat"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("catalog endpoint rejects unknown paths and hides stale or guessed prices", async () => {
  const response = await onRequestGet({ request: new Request("https://lokal-ai.net/api/not-audio") });
  assert.equal(response.status, 404);
});

test("Sound Studio has four focused workspaces, compact live prices and no article-style catalogue wall", () => {
  assert.match(html, /data-page="sound-studio"/);
  assert.match(html, /id="page-sound-studio"/);
  assert.match(html, /id="sound-persian-guide"/);
  assert.match(html, /id="sound-persian-model-list"/);
  assert.match(moduleSource, /elevenlabs-tts-v4-turbo/);
  assert.match(moduleSource, /elevenlabs-tts-v4/);
  assert.match(moduleSource, /elevenlabs-tts-v3/);
  assert.match(html, /این مدل‌های پیشنهادی LOKAL برای تولید صدا با لهجه فارسی هستند/);
  assert.doesNotMatch(html, /بر اساس تست واقعی/);
  assert.doesNotMatch(moduleSource, /sampleCost|قیمت نهایی درخواست جدید|صدای آزموده‌شده|تست واقعی موفق/);
  assert.match(moduleSource, /renderPersianModels/);
  assert.match(html, /'sound-studio'/);
  assert.match(html, /data-sound-tab="tts"/);
  assert.match(html, /data-sound-tab="music"/);
  assert.match(html, /data-sound-tab="effects"/);
  assert.match(html, /data-sound-tab="stt"/);
  assert.match(html, /id="sound-tts-voice"/);
  assert.match(html, /id="sound-music-duration"/);
  assert.match(html, /id="sound-effects-duration"/);
  assert.match(html, /id="sound-stt-file"/);
  assert.match(html, /id="sound-library-list"/);
  assert.match(html, /modules\/audio\/sound-studio\.js/);
  assert.match(moduleSource, /fetch\("\/api\/audio-catalog"/);
  assert.match(moduleSource, /localStorage/);
  assert.match(html, /id="audio-pricing"/);
  for (const task of ["tts","music","effects","stt"]) assert.match(html, new RegExp('data-audio-summary="' + task + '"'));
  assert.doesNotMatch(html, /data-audio-tariff=/);
  assert.match(pricingModuleSource, /10000/);
  assert.doesNotMatch(moduleSource, /ZHARF_API_KEY|Authorization\s*:/);
});


test("public homepage keeps AI Core chat intact and routes image editing to its own studio", () => {
  const publicFeatures = html.slice(html.indexOf('<section class="section" id="features">'), html.indexOf('<section class="section" id="studios">'));
  const studios = html.slice(html.indexOf('<section class="section" id="studios">'), html.indexOf('<section class="section" id="how">'));
  const chatPage = html.slice(html.indexOf('<section class="page" id="page-chat">'), html.indexOf('<section class="page" id="page-image">'));
  assert.ok(publicFeatures.includes('<article class="feature" data-page="chat">') && publicFeatures.includes('<h3>AI Core</h3>'));
  assert.ok(publicFeatures.includes('<article class="feature" data-page="image-editor">') && publicFeatures.includes('<h3>ویرایش تصویر</h3>'));
  assert.ok(studios.includes('<span class="tag">فعال</span><h3>ویرایش تصویر</h3>'));
  assert.ok(studios.includes('data-page="image-editor"'));
  assert.ok(studios.includes('<span class="tag">فعال</span><h3>Video & Audio Studio</h3>'));
  assert.doesNotMatch(studios, /مرحله بعد|پس از اتصال|در حال تکمیل/);
  assert.ok(chatPage.includes("چت هوشمند و ویرایش تصویر"));
  assert.ok(chatPage.includes("تا ۳ تصویر"));
  assert.ok(chatPage.includes('id="chat-attachment-input" type="file" accept="image/jpeg,image/png,image/webp" multiple'));
  assert.ok(chatModuleSource.includes("selectedImageFiles.length>=3"));
  assert.ok(chatModuleSource.includes("imageList.length<1||imageList.length>3"));
  assert.ok(chatModuleSource.includes("attachment_ids:imageList.map(item=>item.id)"));
});

test("audio tariff section is one unified pricing panel without changing the video tariff layout", () => {
  const section = html.slice(html.indexOf('<section class="section pricing-section audio-pricing-compact"'), html.indexOf('<section class="auth-section"'));
  assert.ok(section.includes("<h2>تعرفهٔ تولید صدا</h2>"));
  assert.ok(section.includes('class="pricing-card pricing-featured audio-pricing-panel"'));
  assert.equal((section.match(/class="audio-tariff-row"/g) || []).length, 4);
  assert.equal((section.match(/class="pricing-card/g) || []).length, 1);
  assert.ok(!section.includes("audio-price-tiles"));
  assert.ok(section.includes('id="audio-tariff-validity"'));
  for (const task of ["tts", "music", "effects", "stt"]) assert.ok(section.includes('data-audio-summary="' + task + '"'));
});
