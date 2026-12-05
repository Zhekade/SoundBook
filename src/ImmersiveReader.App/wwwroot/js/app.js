import { demoBook, demoCueSheet, demoResolvedTracks, runDemoSelfChecks } from "./demoBook.js";
import { AudioEngine } from "./audio/audioEngine.js";
import { ReaderSync } from "./readerSync.js";

// 1. Самоперевірка цілісності демо-розділу та verbatimQuote на старті
runDemoSelfChecks();

const urlParams = new URLSearchParams(window.location.search);
const forceElementMode = urlParams.get("audioMode") === "element";
const debugFailFetch = urlParams.get("debugFailFetch") === "1";

// 2. DOM-елементи
const readerColumn = document.getElementById("readerColumn");
const btnUnlockSound = document.getElementById("btnUnlockSound");
const bookTitleBadge = document.getElementById("bookTitleBadge");
const sceneBadge = document.getElementById("sceneBadge");
const indoorBadge = document.getElementById("indoorBadge");
const btnFontDec = document.getElementById("btnFontDec");
const btnFontInc = document.getElementById("btnFontInc");
const btnTheme = document.getElementById("btnTheme");
const btnToggleGuide = document.getElementById("btnToggleGuide");
const btnToggleHud = document.getElementById("btnToggleHud");
const focusGuide = document.getElementById("focusGuide");
const hudSidebar = document.getElementById("hudSidebar");

const btnMute = document.getElementById("btnMute");
const sliderEnv = document.getElementById("sliderEnv");
const sliderMood = document.getElementById("sliderMood");
const sliderSong = document.getElementById("sliderSong");
const valEnv = document.getElementById("valEnv");
const valMood = document.getElementById("valMood");
const valSong = document.getElementById("valSong");

const btnStopSong = document.getElementById("btnStopSong");
const nowPlayingTitle = document.getElementById("nowPlayingTitle");
const nowPlayingMeta = document.getElementById("nowPlayingMeta");
const songProgressBar = document.getElementById("songProgressBar");
const trackWarningBanner = document.getElementById("trackWarningBanner");
const inputUrlP3 = document.getElementById("inputUrlP3");
const inputUrlP14 = document.getElementById("inputUrlP14");
const btnApplyUrls = document.getElementById("btnApplyUrls");
const btnResetTriggers = document.getElementById("btnResetTriggers");

const dbgCtx = document.getElementById("dbgCtx");
const dbgPara = document.getElementById("dbgPara");
const dbgScroll = document.getElementById("dbgScroll");
const dbgScene = document.getElementById("dbgScene");
const dbgLpf = document.getElementById("dbgLpf");
const dbgDuck = document.getElementById("dbgDuck");
const dbgLruCount = document.getElementById("dbgLruCount");
const dbgVoicesBox = document.getElementById("dbgVoicesBox");
const dbgLruBox = document.getElementById("dbgLruBox");
const dbgTriggersBox = document.getElementById("dbgTriggersBox");
const dbgMissingBox = document.getElementById("dbgMissingBox");

bookTitleBadge.textContent = demoBook.title;

// 3. Ініціалізація аудіорушія
const engine = new AudioEngine({
  forceElementMode,
  debugFailFetch,
  onUpdate: () => renderHud()
});

engine.preloadManifest().catch((err) => {
  console.error("[app] Помилка завантаження manifest.json:", err);
});

// 4. Рендеринг абзаців та індикаторів ♪
const triggerByParagraph = new Map();
for (const trig of demoCueSheet.songTriggers) {
  triggerByParagraph.set(trig.paragraph, trig);
}

/** @type {HTMLElement[]} */
const paragraphElements = [];

for (const para of demoBook.paragraphs) {
  const el = document.createElement("div");
  el.className = `reader-paragraph${para.isHeading ? " is-heading" : ""}`;
  el.dataset.paragraphIndex = String(para.index);

  const idxSpan = document.createElement("span");
  idxSpan.className = "para-index-tag";
  idxSpan.textContent = `[${para.index}]`;

  const textSpan = document.createElement("span");
  textSpan.innerHTML = para.contentHtml;

  el.appendChild(idxSpan);
  el.appendChild(textSpan);

  const trigger = triggerByParagraph.get(para.index);
  if (trigger) {
    const br = document.createElement("div");
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `song-cue-chip${trigger.role === "passing_mention" ? " is-passing" : ""}`;
    const roleLabel = trigger.role === "passing_mention" ? "згадка" : "у сцені";
    chip.textContent = `♪ ${trigger.artist} — ${trigger.title} (${roleLabel})`;

    chip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const resolved = demoResolvedTracks[trigger.triggerId];
      engine.playTriggerManually(trigger, resolved);
    });

    br.appendChild(chip);
    el.appendChild(br);
  }

  // Клік по абзацу = миттєва синхронізація сцени без дебаунсу
  el.addEventListener("click", () => {
    readerSync.commitImmediately(para.index, "manual-click");
  });

  readerColumn.appendChild(el);
  paragraphElements.push(el);
}

function highlightActiveParagraph(activeIndex) {
  for (let i = 0; i < paragraphElements.length; i++) {
    paragraphElements[i].classList.toggle("is-active", i === activeIndex);
  }
}

// 5. Запуск трекера скролу
const readerSync = new ReaderSync({
  paragraphElements,
  onParagraphCommitted: (index) => {
    highlightActiveParagraph(index);
    engine.syncToParagraph(index, demoCueSheet, demoResolvedTracks);
  },
  onTelemetryChange: () => renderHud()
});

readerSync.start();

// 6. Обробники UI
btnUnlockSound.addEventListener("click", async () => {
  await engine.unlockAndStart();
  updateSoundButtonState();
  renderHud();
});

function updateSoundButtonState() {
  if (engine.isUnlocked()) {
    btnUnlockSound.textContent = "🔊 Звук активний";
    btnUnlockSound.classList.add("is-active");
  } else {
    btnUnlockSound.textContent = "🔊 Увімкнути звук";
    btnUnlockSound.classList.remove("is-active");
  }
}

btnMute.addEventListener("click", () => {
  const muted = engine.toggleMute();
  btnMute.textContent = muted ? "Unmute" : "Mute";
});

sliderEnv.addEventListener("input", () => {
  const v = Number(sliderEnv.value);
  valEnv.textContent = `${v}%`;
  engine.setLayerVolume("env", v / 100);
});

sliderMood.addEventListener("input", () => {
  const v = Number(sliderMood.value);
  valMood.textContent = `${v}%`;
  engine.setLayerVolume("mood", v / 100);
});

sliderSong.addEventListener("input", () => {
  const v = Number(sliderSong.value);
  valSong.textContent = `${v}%`;
  engine.setLayerVolume("song", v / 100);
});

btnStopSong.addEventListener("click", () => {
  engine.stopSong();
});

btnResetTriggers.addEventListener("click", () => {
  engine.playedTriggers.clear();
  renderHud();
});

// Підстановка тестових previewUrl користувача без редагування коду
inputUrlP3.value = demoResolvedTracks["arcadia_ch1_v1:p3:riders-on-the-storm"].previewUrl;
inputUrlP14.value = demoResolvedTracks["arcadia_ch1_v1:p14:tom-sawyer"].previewUrl;

btnApplyUrls.addEventListener("click", () => {
  demoResolvedTracks["arcadia_ch1_v1:p3:riders-on-the-storm"].previewUrl = inputUrlP3.value.trim();
  demoResolvedTracks["arcadia_ch1_v1:p14:tom-sawyer"].previewUrl = inputUrlP14.value.trim();
  engine.playedTriggers.clear();
  engine.trackPlayer.lastWarning = "URL оновлено, playedTriggers очищено для тесту.";
  renderHud();
});

// Налаштування шрифту й теми
let fontRem = 1.2;
btnFontDec.addEventListener("click", () => {
  fontRem = Math.max(0.95, Number((fontRem - 0.1).toFixed(2)));
  document.documentElement.style.setProperty("--reader-font-size", `${fontRem}rem`);
});
btnFontInc.addEventListener("click", () => {
  fontRem = Math.min(1.65, Number((fontRem + 0.1).toFixed(2)));
  document.documentElement.style.setProperty("--reader-font-size", `${fontRem}rem`);
});

const themes = [
  { id: "dark", label: "Тема: Ніч" },
  { id: "sepia", label: "Тема: Сепія" },
  { id: "light", label: "Тема: День" }
];
let themeIdx = 0;
btnTheme.addEventListener("click", () => {
  themeIdx = (themeIdx + 1) % themes.length;
  document.body.dataset.theme = themes[themeIdx].id;
  btnTheme.textContent = themes[themeIdx].label;
});

btnToggleGuide.addEventListener("click", () => {
  focusGuide.hidden = !focusGuide.hidden;
});

btnToggleHud.addEventListener("click", () => {
  if (window.innerWidth <= 960) {
    hudSidebar.classList.toggle("is-collapsed");
  } else {
    hudSidebar.hidden = !hudSidebar.hidden;
  }
});

// 7. Живе оновлення Debug HUD (~8 Гц для відображення плавних кривих gain та LPF)
function renderHud() {
  updateSoundButtonState();
  const diag = engine.getDiagnostics();
  const syncDiag = readerSync.getDiagnostics();

  sceneBadge.textContent = diag.currentSceneLabel;
  indoorBadge.hidden = !diag.indoorFilter;

  dbgCtx.textContent = `${diag.ctxState}${diag.sampleRate ? ` (${diag.sampleRate} Гц)` : ""}`;
  dbgPara.textContent = `#${syncDiag.committedIndex} / канд #${syncDiag.candidateIndex}`;
  dbgScroll.textContent = `${syncDiag.velocityPxPerSec} px/s (${syncDiag.activeDebounceMs} мс${syncDiag.isDebouncing ? " ⏳" : ""})`;
  dbgScene.textContent = diag.currentSceneLabel;
  dbgLpf.textContent = `${diag.outdoorLpfHz} Гц (${diag.indoorFilter ? "INDOOR ON" : "OUTDOOR"})`;
  dbgDuck.textContent = `env:${diag.envDuckGain.toFixed(2)} / mood:${diag.moodDuckGain.toFixed(2)}`;
  dbgLruCount.textContent = `${diag.lru.size} / ${diag.lru.maxEntries} (pin: ${diag.lru.pinnedCount})`;

  const voiceLines = [];
  for (const v of diag.envVoices) {
    voiceLines.push(`env:${v.tag} [${v.zone}, ${v.sourceType}] gain=${v.liveGain}->${v.targetGain}`);
  }
  if (diag.moodVoice) {
    const m = diag.moodVoice;
    voiceLines.push(`mood:${m.tag} [${m.sourceType}] gain=${m.liveGain}->${m.targetGain}`);
  } else {
    voiceLines.push("mood: silence");
  }
  if (diag.fadingVoiceCount > 0) {
    voiceLines.push(`(у затуханні: ${diag.fadingVoiceCount})`);
  }
  dbgVoicesBox.textContent = voiceLines.join(" | ");

  dbgLruBox.textContent = diag.lru.keys.length > 0
    ? `LRU: ${diag.lru.keys.join(", ")}`
    : "LRU: порожній (немає завантажених файлів)";

  dbgTriggersBox.textContent = `playedTriggers (${diag.playedTriggers.length}): ${
    diag.playedTriggers.length > 0 ? diag.playedTriggers.join(", ") : "—"
  }`;

  if (diag.lru.missingAssets.length > 0) {
    dbgMissingBox.hidden = false;
    dbgMissingBox.textContent = `fallbackSynth (файл відсутній): ${diag.lru.missingAssets.join(", ")}`;
  } else {
    dbgMissingBox.hidden = true;
  }

  // Now Playing
  const tr = diag.track;
  btnStopSong.hidden = !tr.isPlaying;
  if (tr.isPlaying && tr.activeTitle) {
    nowPlayingTitle.textContent = tr.activeTitle;
    nowPlayingMeta.textContent = `${tr.mode} • ${tr.progressSec.toFixed(1)} / ${tr.durationSec.toFixed(1)} с`;
    const pct = tr.durationSec > 0 ? Math.min(100, (tr.progressSec / tr.durationSec) * 100) : 0;
    songProgressBar.style.width = `${pct}%`;
  } else {
    nowPlayingTitle.textContent = "Немає активного треку";
    nowPlayingMeta.textContent = `Режим плеєра: ${tr.mode}`;
    songProgressBar.style.width = "0%";
  }

  if (tr.lastWarning) {
    trackWarningBanner.hidden = false;
    trackWarningBanner.textContent = tr.lastWarning;
  } else {
    trackWarningBanner.hidden = true;
  }
}

setInterval(renderHud, 125);
renderHud();
