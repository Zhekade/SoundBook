/**
 * audioEngine.js
 * Координатор 3-шарового аудіорушія для Зрізу 1a:
 * - Шар 1: Оточення (макс. 2 голоси; zone="outside" йде через outdoorLPF, zone="inside" в обхід фільтра).
 * - Шар 2: Настрій (макс. 1 голос або silence).
 * - Шар 3: Дієгетична пісня (TrackPlayer з синхронним дакінгом/ан-дакінгом).
 * - Реконсиляція голосів за тегом (спільний тег між сценами НЕ перезапускається, змінює лише gain за 2.5с).
 * - Equal-power криві переходів (cos/sin) та DynamicsCompressorNode як майстер-лімітер.
 */

import { LoopSampler } from "./loopSampler.js";
import { createFallbackEnvVoice, createFallbackMoodVoice } from "./fallbackSynth.js";
import { TrackPlayer } from "./trackPlayer.js";

const SCENE_CROSSFADE_SEC = 2.5;
const INDOOR_LPF_HZ = 480;
const OUTDOOR_LPF_HZ = 20000;
const ENV_DUCK_RATIO = 0.20;

function cancelAndHoldParam(param, ctx, fallbackValue) {
  const now = ctx.currentTime;
  if (typeof param.cancelAndHoldAtTime === "function") {
    param.cancelAndHoldAtTime(now);
  } else {
    const current = Number.isFinite(param.value) ? param.value : fallbackValue;
    param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
  }
}

function rampEqualPower(param, ctx, fromVal, toVal, durationSec) {
  const now = ctx.currentTime;
  cancelAndHoldParam(param, ctx, fromVal);

  const actualStart = Number.isFinite(param.value) ? param.value : fromVal;
  if (durationSec <= 0.02 || Math.abs(actualStart - toVal) < 0.001) {
    param.setValueAtTime(toVal, now);
    return;
  }

  const steps = 48;
  const curve = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    if (actualStart <= 0.001 && toVal > 0) {
      // Equal-power fade-in: sin(t * pi/2)
      curve[i] = toVal * Math.sin(t * Math.PI * 0.5);
    } else if (toVal <= 0.001 && actualStart > 0) {
      // Equal-power fade-out: cos(t * pi/2)
      curve[i] = actualStart * Math.cos(t * Math.PI * 0.5);
    } else {
      // Плавна косинусна інтерполяція при зміні гучності активного голосу (напр. 0.65 -> 0.45)
      const s = 0.5 * (1 - Math.cos(t * Math.PI));
      curve[i] = actualStart + (toVal - actualStart) * s;
    }
  }

  param.setValueCurveAtTime(curve, now, durationSec);
}

export class AudioEngine {
  constructor({ forceElementMode = false, debugFailFetch = false, onUpdate = () => {} } = {}) {
    this.onUpdate = onUpdate;
    this.ctx = null;
    this.sampler = new LoopSampler(5, 1.5);

    // Вузли графа
    this.masterLimiter = null;
    this.masterGain = null;
    this.outdoorLPF = null;
    this.envDuckGain = null;
    this.envUserGain = null;
    this.moodDuckGain = null;
    this.moodUserGain = null;

    // Рівні користувача
    this.userVolumes = {
      env: 0.75,
      mood: 0.65,
      song: 0.85,
      muted: false
    };

    // Стан голосів і сцен
    /** @type {Map<string, { tag: string, zone: string, targetIntensity: number, handle: any, generation: number }>} */
    this.activeEnvVoices = new Map();
    /** @type {{ tag: string, targetIntensity: number, handle: any, generation: number } | null} */
    this.activeMoodVoice = null;
    this.fadingVoiceCount = 0;
    this.reconcileCounter = 0;

    this.currentScene = null;
    this.appliedUnlockedScene = null;
    this.pendingScene = null;
    this.lastSyncArgs = null;
    this.indoorFilterActive = false;

    /** @type {Set<string>} */
    this.playedTriggers = new Set();
    /** @type {Set<string>} */
    this.inFlightTriggers = new Set();

    this.trackPlayer = new TrackPlayer({
      forceElementMode,
      debugFailFetch,
      onDuckStart: (rampSec) => this.applyDucking(rampSec),
      onScheduleUnduckAtAudioTime: (audioTime, rampSec) => this.scheduleUnduckAtTime(audioTime, rampSec),
      onUnduckNow: (rampSec) => this.restoreFromDuckingNow(rampSec),
      onStateChange: () => this.onUpdate()
    });
  }

  async preloadManifest() {
    return this.sampler.loadManifest();
  }

  isUnlocked() {
    return Boolean(this.ctx && this.ctx.state === "running");
  }

  /**
   * Викликається безпосередньо в обробнику кліку кнопки «Увімкнути звук».
   */
  async unlockAndStart() {
    // Налаштування медіа-сесії для iOS 17+ (щоб фізичний перемикач тиші не глушив Web Audio)
    if (typeof navigator !== "undefined" && "audioSession" in navigator && navigator.audioSession) {
      try {
        navigator.audioSession.type = "playback";
      } catch {}
    }

    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: "playback" });
      this.buildMasterGraph();
      this.ctx.addEventListener("statechange", () => this.onUpdate());
    }

    // Одночасно розблоковуємо єдиний <audio> елемент для резервного режиму на iOS Safari
    this.trackPlayer.unlockInUserGesture();

    if (this.ctx.state !== "running") {
      await this.ctx.resume();
    }

    await this.sampler.loadManifest();

    if (this.lastSyncArgs) {
      const { paragraphIndex, cueSheet, resolvedTracks } = this.lastSyncArgs;
      await this.syncToParagraph(paragraphIndex, cueSheet, resolvedTracks);
    } else if (this.pendingScene) {
      await this.applyScene(this.pendingScene);
    }

    this.onUpdate();
  }

  buildMasterGraph() {
    const ctx = this.ctx;

    this.masterLimiter = ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -3.0;
    this.masterLimiter.knee.value = 6.0;
    this.masterLimiter.ratio.value = 12.0;
    this.masterLimiter.attack.value = 0.003;
    this.masterLimiter.release.value = 0.15;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.userVolumes.muted ? 0 : 1;

    // Шар 1: шина зовнішніх звуків -> outdoorLPF -> envDuckGain -> envUserGain -> masterLimiter
    this.outdoorLPF = ctx.createBiquadFilter();
    this.outdoorLPF.type = "lowpass";
    this.outdoorLPF.frequency.value = OUTDOOR_LPF_HZ;
    this.outdoorLPF.Q.value = 0.7;

    this.envDuckGain = ctx.createGain();
    this.envDuckGain.gain.value = 1.0;

    this.envUserGain = ctx.createGain();
    this.envUserGain.gain.value = this.userVolumes.env;

    this.outdoorLPF.connect(this.envDuckGain);
    this.envDuckGain.connect(this.envUserGain);
    this.envUserGain.connect(this.masterLimiter);

    // Шар 2: moodDuckGain -> moodUserGain -> masterLimiter
    this.moodDuckGain = ctx.createGain();
    this.moodDuckGain.gain.value = 1.0;

    this.moodUserGain = ctx.createGain();
    this.moodUserGain.gain.value = this.userVolumes.mood;

    this.moodDuckGain.connect(this.moodUserGain);
    this.moodUserGain.connect(this.masterLimiter);

    this.masterLimiter.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);
  }

  applyDucking(rampSec = 1.5) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    cancelAndHoldParam(this.envDuckGain.gain, this.ctx, 1.0);
    cancelAndHoldParam(this.moodDuckGain.gain, this.ctx, 1.0);
    this.envDuckGain.gain.linearRampToValueAtTime(ENV_DUCK_RATIO, now + rampSec);
    this.moodDuckGain.gain.linearRampToValueAtTime(0.0, now + rampSec);
  }

  scheduleUnduckAtTime(startAudioTime, rampSec = 3.5) {
    if (!this.ctx) return;
    this.envDuckGain.gain.setValueAtTime(ENV_DUCK_RATIO, startAudioTime);
    this.envDuckGain.gain.linearRampToValueAtTime(1.0, startAudioTime + rampSec);
    this.moodDuckGain.gain.setValueAtTime(0.0, startAudioTime);
    this.moodDuckGain.gain.linearRampToValueAtTime(1.0, startAudioTime + rampSec);
  }

  restoreFromDuckingNow(rampSec = 3.0) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    cancelAndHoldParam(this.envDuckGain.gain, this.ctx, ENV_DUCK_RATIO);
    cancelAndHoldParam(this.moodDuckGain.gain, this.ctx, 0.0);
    this.envDuckGain.gain.linearRampToValueAtTime(1.0, now + rampSec);
    this.moodDuckGain.gain.linearRampToValueAtTime(1.0, now + rampSec);
  }

  setLayerVolume(layer, value) {
    const clamped = Math.max(0, Math.min(1, value));
    this.userVolumes[layer] = clamped;
    if (layer === "song") {
      this.trackPlayer.setUserVolume(clamped);
    } else if (this.ctx) {
      const targetNode = layer === "env" ? this.envUserGain : this.moodUserGain;
      targetNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.05);
    }
    this.onUpdate();
  }

  toggleMute() {
    this.userVolumes.muted = !this.userVolumes.muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.userVolumes.muted ? 0 : 1, this.ctx.currentTime, 0.05);
    }
    if (this.userVolumes.muted && this.trackPlayer.elementPlayState && this.trackPlayer.supportsElementVolume) {
      this.trackPlayer.audioEl.volume = 0;
    }
    this.onUpdate();
    return this.userVolumes.muted;
  }

  fadeOutAndDisposeVoice(handle, currentTarget) {
    if (!this.ctx || !handle) return;
    this.fadingVoiceCount += 1;
    rampEqualPower(handle.voiceGain.gain, this.ctx, currentTarget, 0, SCENE_CROSSFADE_SEC);
    setTimeout(() => {
      handle.stopAndDispose();
      this.fadingVoiceCount = Math.max(0, this.fadingVoiceCount - 1);
      this.onUpdate();
    }, Math.ceil((SCENE_CROSSFADE_SEC + 0.15) * 1000));
  }

  setIndoorFilter(isIndoor) {
    this.indoorFilterActive = Boolean(isIndoor);
    if (!this.ctx || !this.outdoorLPF) return;
    const now = this.ctx.currentTime;
    const targetHz = this.indoorFilterActive ? INDOOR_LPF_HZ : OUTDOOR_LPF_HZ;
    cancelAndHoldParam(this.outdoorLPF.frequency, this.ctx, this.outdoorLPF.frequency.value);
    const safeCurrent = Math.max(80, this.outdoorLPF.frequency.value || OUTDOOR_LPF_HZ);
    this.outdoorLPF.frequency.setValueAtTime(safeCurrent, now);
    this.outdoorLPF.frequency.exponentialRampToValueAtTime(targetHz, now + 2.0);
  }

  /**
   * Реконсиляція сцен за тегами:
   * - спільні теги продовжують грати без перезапуску (оновлюється лише gain);
   * - зниклі теги плавно гаснуть і відкріплюються з LRU;
   * - нові теги плавно входять (макс. 2 env + 1 mood).
   */
  async applyScene(scene) {
    this.currentScene = scene;
    this.pendingScene = scene;
    if (!this.isUnlocked()) {
      this.onUpdate();
      return;
    }

    const gen = ++this.reconcileCounter;
    this.appliedUnlockedScene = scene;
    this.setIndoorFilter(scene.indoorFilter);

    // 1. Реконсиляція Шару 1 (env — макс. 2 доріжки)
    const desiredEnvs = (scene.environments || []).slice(0, 2);
    const desiredEnvMap = new Map(desiredEnvs.map((e) => [e.type, Math.max(0, Math.min(1, e.intensity))]));

    // Гасимо теги, яких немає у новій сцені
    for (const [tag, voiceEntry] of Array.from(this.activeEnvVoices.entries())) {
      if (!desiredEnvMap.has(tag)) {
        this.activeEnvVoices.delete(tag);
        this.fadeOutAndDisposeVoice(voiceEntry.handle, voiceEntry.targetIntensity);
      }
    }

    // Оновлюємо існуючі або запускаємо нові теги оточення
    for (const [tag, targetIntensity] of desiredEnvMap.entries()) {
      const existing = this.activeEnvVoices.get(tag);
      if (existing) {
        existing.targetIntensity = targetIntensity;
        rampEqualPower(existing.handle.voiceGain.gain, this.ctx, existing.handle.voiceGain.gain.value, targetIntensity, SCENE_CROSSFADE_SEC);
      } else {
        const meta = this.sampler.getEnvMeta(tag);
        const zone = meta?.zone === "inside" ? "inside" : "outside";
        // Маршрутизація за полем zone з manifest.json: inside обходить outdoorLPF!
        const destNode = zone === "inside" ? this.envDuckGain : this.outdoorLPF;

        let handle = await this.sampler.createSampleVoice(this.ctx, "env", tag, destNode);
        if (gen !== this.reconcileCounter) {
          if (handle) handle.stopAndDispose();
          return;
        }
        if (!handle) {
          handle = createFallbackEnvVoice(this.ctx, tag, destNode);
        }

        this.activeEnvVoices.set(tag, { tag, zone, targetIntensity, handle, generation: gen });
        rampEqualPower(handle.voiceGain.gain, this.ctx, 0, targetIntensity, SCENE_CROSSFADE_SEC);
      }
    }

    // 2. Реконсиляція Шару 2 (mood — макс. 1 доріжка або silence)
    const desiredTheme = scene.mood?.theme || "silence";
    const desiredMoodIntensity = desiredTheme === "silence"
      ? 0
      : Math.max(0, Math.min(1, scene.mood?.intensity ?? 0.5));

    if (desiredTheme === "silence") {
      if (this.activeMoodVoice) {
        const prev = this.activeMoodVoice;
        this.activeMoodVoice = null;
        this.fadeOutAndDisposeVoice(prev.handle, prev.targetIntensity);
      }
    } else if (this.activeMoodVoice && this.activeMoodVoice.tag === desiredTheme) {
      this.activeMoodVoice.targetIntensity = desiredMoodIntensity;
      rampEqualPower(
        this.activeMoodVoice.handle.voiceGain.gain,
        this.ctx,
        this.activeMoodVoice.handle.voiceGain.gain.value,
        desiredMoodIntensity,
        SCENE_CROSSFADE_SEC
      );
    } else {
      if (this.activeMoodVoice) {
        const prev = this.activeMoodVoice;
        this.activeMoodVoice = null;
        this.fadeOutAndDisposeVoice(prev.handle, prev.targetIntensity);
      }

      let moodHandle = await this.sampler.createSampleVoice(this.ctx, "mood", desiredTheme, this.moodDuckGain);
      if (gen !== this.reconcileCounter) {
        if (moodHandle) moodHandle.stopAndDispose();
        return;
      }
      if (!moodHandle) {
        moodHandle = createFallbackMoodVoice(this.ctx, desiredTheme, this.moodDuckGain);
      }

      this.activeMoodVoice = {
        tag: desiredTheme,
        targetIntensity: desiredMoodIntensity,
        handle: moodHandle,
        generation: gen
      };
      rampEqualPower(moodHandle.voiceGain.gain, this.ctx, 0, desiredMoodIntensity, SCENE_CROSSFADE_SEC);
    }

    this.onUpdate();
  }

  /**
   * Синхронізація активного абзацу:
   * 1) перемикає сцену (якщо змінилася);
   * 2) гасить автозапущену пісню, якщо читач проскролив назад (< trigger.paragraph) або вперед (> fadeOutAtParagraph);
   * 3) одноразово запускає авто-тригери playing_in_scene / character_memory.
   */
  async syncToParagraph(paragraphIndex, cueSheet, resolvedTracks) {
    this.lastSyncArgs = { paragraphIndex, cueSheet, resolvedTracks };
    const scene = cueSheet.scenes.find(
      (s) => paragraphIndex >= s.fromParagraph && paragraphIndex <= s.toParagraph
    );
    if (
      scene &&
      (scene !== this.currentScene || (this.isUnlocked() && scene !== this.appliedUnlockedScene))
    ) {
      await this.applyScene(scene);
    }

    // Перевірка виходу за межі активної авто-пісні (як уперед, так і назад!)
    if (this.trackPlayer.isPlaying() && !this.trackPlayer.activeIsManual && this.trackPlayer.activeTrigger) {
      const activeTrig = this.trackPlayer.activeTrigger;
      if (paragraphIndex < activeTrig.paragraph || paragraphIndex > activeTrig.fadeOutAtParagraph) {
        this.trackPlayer.fadeOutEarly(2.0);
      }
    }

    if (!this.isUnlocked()) {
      this.onUpdate();
      return;
    }

    // Автоматичні тригери на поточному абзаці (не для passing_mention!)
    const autoTrigger = cueSheet.songTriggers.find(
      (t) =>
        t.paragraph === paragraphIndex &&
        (t.role === "playing_in_scene" || t.role === "character_memory")
    );

    if (
      autoTrigger &&
      !this.playedTriggers.has(autoTrigger.triggerId) &&
      !this.inFlightTriggers.has(autoTrigger.triggerId)
    ) {
      const track = resolvedTracks[autoTrigger.triggerId];
      const roleScale = autoTrigger.role === "character_memory" ? 0.65 : 1.0;
      this.inFlightTriggers.add(autoTrigger.triggerId);
      try {
        const started = await this.trackPlayer.play(this.ctx, this.masterLimiter, autoTrigger, track, {
          isManual: false,
          roleScale
        });
        // Пропущена (без previewUrl) або невдала пісня НЕ додається у playedTriggers
        if (started) {
          this.playedTriggers.add(autoTrigger.triggerId);
        }
      } finally {
        this.inFlightTriggers.delete(autoTrigger.triggerId);
      }
    }

    this.onUpdate();
  }

  /**
   * Ручний запуск кліком по іконці ♪ (ігнорує playedTriggers і працює також для passing_mention).
   */
  async playTriggerManually(trigger, track) {
    if (!this.isUnlocked()) {
      await this.unlockAndStart();
    }
    const started = await this.trackPlayer.play(this.ctx, this.masterLimiter, trigger, track, {
      isManual: true,
      roleScale: 1.0
    });
    if (started) {
      this.playedTriggers.add(trigger.triggerId);
    }
    this.onUpdate();
  }

  stopSong() {
    this.trackPlayer.fadeOutEarly(1.2);
  }

  getDiagnostics() {
    const envVoices = [];
    for (const v of this.activeEnvVoices.values()) {
      envVoices.push({
        tag: v.tag,
        zone: v.zone,
        sourceType: v.handle.sourceType,
        targetGain: v.targetIntensity,
        liveGain: Number((v.handle.voiceGain.gain.value || 0).toFixed(3))
      });
    }

    const moodVoice = this.activeMoodVoice
      ? {
          tag: this.activeMoodVoice.tag,
          sourceType: this.activeMoodVoice.handle.sourceType,
          targetGain: this.activeMoodVoice.targetIntensity,
          liveGain: Number((this.activeMoodVoice.handle.voiceGain.gain.value || 0).toFixed(3))
        }
      : null;

    return {
      ctxState: this.ctx ? this.ctx.state : "uninitialized",
      sampleRate: this.ctx ? this.ctx.sampleRate : 0,
      currentSceneLabel: this.currentScene?.summaryLabel || "Очікування...",
      indoorFilter: this.indoorFilterActive,
      outdoorLpfHz: this.outdoorLPF ? Math.round(this.outdoorLPF.frequency.value) : OUTDOOR_LPF_HZ,
      envDuckGain: this.envDuckGain ? Number(this.envDuckGain.gain.value.toFixed(2)) : 1,
      moodDuckGain: this.moodDuckGain ? Number(this.moodDuckGain.gain.value.toFixed(2)) : 1,
      envVoices,
      moodVoice,
      fadingVoiceCount: this.fadingVoiceCount,
      playedTriggers: Array.from(this.playedTriggers),
      lru: this.sampler.getCacheDiagnostics(),
      track: this.trackPlayer.getDiagnostics()
    };
  }
}
