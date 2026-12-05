/**
 * trackPlayer.js
 * Керує відтворенням 30-секундних прев'ю пісень (Шар 3):
 * - Штатний шлях: fetch(previewUrl) -> decodeAudioData -> AudioBufferSourceNode(loop=false) ->
 *   Peaking EQ (-3.5 dB @ 2 kHz) -> GainNode (AudioParam fade-in 1.8с та fade-out за 3.5с до кінця).
 * - Синхронний ан-дакінг: повернення Шарів 1 і 2 стартує ОДНОЧАСНО з початком fade-out пісні.
 * - Фолбек: єдиний екземпляр <audio> без атрибута crossorigin, розблокований у кліку користувача (для iOS Safari),
 *   з перевіркою read-back на .volume. Вмикається при ?audioMode=element, ?debugFailFetch=1 або помилці fetch/CORS.
 */

// Мінімальний валідний тихий WAV (1 семпл тиші) для легального розблокування <audio> у жесті на iOS Safari
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export class TrackPlayer {
  /**
   * @param {{
   *   forceElementMode?: boolean,
   *   debugFailFetch?: boolean,
   *   onDuckStart: (rampSec: number) => void,
   *   onScheduleUnduckAtAudioTime: (audioTime: number, rampSec: number) => void,
   *   onUnduckNow: (rampSec: number) => void,
   *   onStateChange?: () => void
   * }} options
   */
  constructor(options) {
    this.forceElementMode = Boolean(options.forceElementMode);
    this.debugFailFetch = Boolean(options.debugFailFetch);
    this.onDuckStart = options.onDuckStart;
    this.onScheduleUnduckAtAudioTime = options.onScheduleUnduckAtAudioTime;
    this.onUnduckNow = options.onUnduckNow;
    this.onStateChange = options.onStateChange || (() => {});

    this.userVolume = 0.85;
    this.activeSessionId = 0;
    this.activeTrigger = null;
    this.activeTrack = null;
    this.activeIsManual = false;
    this.currentMode = this.forceElementMode ? "HTMLAudio (?audioMode=element)" : "WebAudio Buffer";
    this.lastWarning = "";

    // Стан активного WebAudio-відтворення
    this.bufferPlayState = null;

    // Єдиний екземпляр <audio> для всієї сесії (без crossorigin!)
    this.audioEl = new Audio();
    this.audioEl.preload = "auto";
    this.audioEl.loop = false;
    this.audioElUnlocked = false;
    this.supportsElementVolume = true;
    this.elementRafId = null;
    this.elementPlayState = null;
  }

  /**
   * Викликається синхронно всередині кліку користувача «Увімкнути звук».
   */
  unlockInUserGesture() {
    if (this.audioElUnlocked) return;

    // Перевірка read-back для .volume (на iOS Safari .volume завжди лишається 1.0)
    try {
      const prev = this.audioEl.volume;
      this.audioEl.volume = 0.5;
      this.supportsElementVolume = Math.abs(this.audioEl.volume - 0.5) < 0.05;
      this.audioEl.volume = prev;
    } catch {
      this.supportsElementVolume = false;
    }

    try {
      this.audioEl.src = SILENT_WAV_DATA_URI;
      const playPromise = this.audioEl.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            this.audioEl.pause();
            this.audioEl.currentTime = 0;
            this.audioElUnlocked = true;
          })
          .catch(() => {
            this.audioElUnlocked = true;
          });
      } else {
        this.audioElUnlocked = true;
      }
    } catch {
      this.audioElUnlocked = true;
    }
  }

  setUserVolume(value) {
    this.userVolume = Math.max(0, Math.min(1, value));
    if (this.bufferPlayState && this.bufferPlayState.userVolumeGain) {
      const { ctx, userVolumeGain } = this.bufferPlayState;
      userVolumeGain.gain.setTargetAtTime(this.userVolume, ctx.currentTime, 0.06);
    }
    if (this.elementPlayState && this.supportsElementVolume && !this.elementPlayState.fading) {
      this.audioEl.volume = Math.min(1, this.userVolume * this.elementPlayState.roleScale);
    }
  }

  isPlaying() {
    return Boolean(this.bufferPlayState || this.elementPlayState);
  }

  /**
   * Запускає трек для тригера. Повертає true, якщо запуск ініційовано, або false якщо URL відсутній.
   */
  async play(ctx, masterDestination, trigger, track, { isManual = false, roleScale = 1.0 } = {}) {
    const previewUrl = track?.previewUrl?.trim() || "";
    if (!previewUrl) {
      const msg = `Пісня пропущена ("${trigger.artist} — ${trigger.title}"): previewUrl не задано`;
      console.warn(`[trackPlayer] ${msg}`);
      this.lastWarning = msg;
      this.onStateChange();
      return false;
    }

    // Якщо попередній трек ще грає — м'яко прибираємо його без скидання дакінгу
    this.stopImmediateInternal(false);

    const sessionId = ++this.activeSessionId;
    this.activeTrigger = trigger;
    this.activeTrack = track;
    this.activeIsManual = isManual;
    this.lastWarning = "";
    this.onStateChange();

    if (!this.forceElementMode) {
      try {
        if (this.debugFailFetch) {
          throw new TypeError("Штучна помилка fetch/CORS (?debugFailFetch=1)");
        }
        const resp = await fetch(previewUrl);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const arrayBuf = await resp.arrayBuffer();
        const decodedBuffer = await ctx.decodeAudioData(arrayBuf);

        // Перевірка, що поки йшло завантаження не запустили інший трек / зупинку
        if (sessionId !== this.activeSessionId) {
          return false;
        }

        this.currentMode = "WebAudio Buffer";
        this.startBufferPlayback(ctx, masterDestination, decodedBuffer, sessionId, roleScale);
        return true;
      } catch (err) {
        if (sessionId !== this.activeSessionId) return false;
        const reason = err?.message || String(err);
        this.lastWarning = `Фолбек <audio>: ${reason}`;
        console.warn(`[trackPlayer] Перехід на фолбек <audio> через помилку fetch/decode (${reason})`);
      }
    }

    this.currentMode = this.forceElementMode ? "HTMLAudio (?audioMode=element)" : "HTMLAudio (фолбек)";
    return this.startElementPlayback(previewUrl, sessionId, roleScale);
  }

  startBufferPlayback(ctx, masterDestination, audioBuffer, sessionId, roleScale) {
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.loop = false;

    const vocalEq = ctx.createBiquadFilter();
    vocalEq.type = "peaking";
    vocalEq.frequency.value = 2000;
    vocalEq.Q.value = 1.0;
    vocalEq.gain.value = -3.5;

    const envelopeGain = ctx.createGain();
    const userVolumeGain = ctx.createGain();
    userVolumeGain.gain.value = this.userVolume;

    source.connect(vocalEq);
    vocalEq.connect(envelopeGain);
    envelopeGain.connect(userVolumeGain);
    userVolumeGain.connect(masterDestination);

    const t0 = ctx.currentTime;
    const duration = audioBuffer.duration;
    const peakGain = Math.max(0.001, Math.min(1.0, roleScale));
    const fadeInDur = Math.min(1.8, duration * 0.25);
    const fadeOutDur = Math.min(3.5, duration * 0.45);
    const fadeOutStart = t0 + Math.max(fadeInDur + 0.1, duration - fadeOutDur);
    const endTime = t0 + duration;

    envelopeGain.gain.setValueAtTime(0, t0);
    envelopeGain.gain.linearRampToValueAtTime(peakGain, t0 + fadeInDur);
    envelopeGain.gain.setValueAtTime(peakGain, fadeOutStart);
    envelopeGain.gain.linearRampToValueAtTime(0, endTime);

    // Дакінг на старті + планування ан-дакінгу рівно в момент початку fade-out!
    this.onDuckStart(1.5);
    this.onScheduleUnduckAtAudioTime(fadeOutStart, fadeOutDur);

    this.bufferPlayState = {
      ctx,
      source,
      vocalEq,
      envelopeGain,
      userVolumeGain,
      startTime: t0,
      duration,
      fadeOutStart,
      roleScale: peakGain,
      earlyFading: false
    };

    source.onended = () => {
      if (!this.bufferPlayState || this.activeSessionId !== sessionId) return;
      try {
        source.disconnect();
        vocalEq.disconnect();
        envelopeGain.disconnect();
        userVolumeGain.disconnect();
      } catch {}
      // Звільняємо посилання на буфер для GC
      source.buffer = null;
      this.bufferPlayState = null;
      this.activeTrigger = null;
      this.activeTrack = null;
      this.onStateChange();
    };

    source.start(t0);
    this.onStateChange();
  }

  startElementPlayback(previewUrl, sessionId, roleScale) {
    if (this.elementRafId) {
      cancelAnimationFrame(this.elementRafId);
      this.elementRafId = null;
    }

    const targetPeak = Math.max(0.05, Math.min(1.0, this.userVolume * roleScale));
    this.audioEl.pause();
    this.audioEl.src = previewUrl;
    this.audioEl.currentTime = 0;

    if (this.supportsElementVolume) {
      this.audioEl.volume = 0;
    }

    const state = {
      sessionId,
      roleScale,
      startedAtMs: performance.now(),
      unduckTriggered: false,
      earlyFadeStartMs: null,
      earlyFadeFromVol: targetPeak,
      earlyFadeDurSec: 2.0,
      fading: true
    };
    this.elementPlayState = state;

    this.onDuckStart(1.5);

    const cleanup = (triggerUnduckIfMissed) => {
      if (this.elementRafId) {
        cancelAnimationFrame(this.elementRafId);
        this.elementRafId = null;
      }
      if (this.activeSessionId !== sessionId) return;
      if (triggerUnduckIfMissed && !state.unduckTriggered) {
        state.unduckTriggered = true;
        this.onUnduckNow(3.0);
      }
      this.elementPlayState = null;
      this.activeTrigger = null;
      this.activeTrack = null;
      this.onStateChange();
    };

    this.audioEl.onended = () => cleanup(true);
    this.audioEl.onerror = () => {
      this.lastWarning = "Помилка відтворення <audio> елемента";
      cleanup(true);
    };

    const tick = () => {
      if (this.activeSessionId !== sessionId || !this.elementPlayState) return;
      const nowMs = performance.now();
      const elapsedSec = (nowMs - state.startedAtMs) / 1000;
      const dur = Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
        ? this.audioEl.duration
        : 30.0;
      const remainingSec = Math.max(0, dur - this.audioEl.currentTime);
      const maxVol = Math.max(0, Math.min(1, this.userVolume * state.roleScale));

      if (state.earlyFadeStartMs !== null) {
        const earlyElapsed = (nowMs - state.earlyFadeStartMs) / 1000;
        const progress = Math.min(1, earlyElapsed / state.earlyFadeDurSec);
        if (this.supportsElementVolume) {
          this.audioEl.volume = Math.max(0, state.earlyFadeFromVol * (1 - progress));
        }
        if (progress >= 1) {
          this.audioEl.pause();
          cleanup(false);
          return;
        }
      } else {
        // Синхронний старт ан-дакінгу за 3.5 с до кінця прев'ю
        if (!state.unduckTriggered && remainingSec <= 3.5 && this.audioEl.currentTime > 1.0) {
          state.unduckTriggered = true;
          this.onUnduckNow(Math.max(1.5, remainingSec));
        }

        if (this.supportsElementVolume) {
          if (elapsedSec < 1.8) {
            state.fading = true;
            this.audioEl.volume = maxVol * (elapsedSec / 1.8);
          } else if (remainingSec <= 3.5 && this.audioEl.currentTime > 1.0) {
            state.fading = true;
            this.audioEl.volume = maxVol * Math.max(0, remainingSec / 3.5);
          } else {
            state.fading = false;
            this.audioEl.volume = maxVol;
          }
        }
      }

      this.elementRafId = requestAnimationFrame(tick);
    };

    return this.audioEl.play()
      .then(() => {
        if (this.activeSessionId !== sessionId) return false;
        this.elementRafId = requestAnimationFrame(tick);
        this.onStateChange();
        return true;
      })
      .catch((err) => {
        this.lastWarning = `Не вдалося запустити <audio>: ${err?.message || err}`;
        cleanup(true);
        return false;
      });
  }

  /**
   * Плавне дострокове гасіння (при виході читача за межі абзаців пісні вперед або назад).
   */
  fadeOutEarly(fadeSec = 2.0) {
    if (this.bufferPlayState && !this.bufferPlayState.earlyFading) {
      const st = this.bufferPlayState;
      st.earlyFading = true;
      const now = st.ctx.currentTime;
      const param = st.envelopeGain.gain;

      if (typeof param.cancelAndHoldAtTime === "function") {
        param.cancelAndHoldAtTime(now);
      } else {
        const approx = param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(approx, now);
      }
      param.linearRampToValueAtTime(0, now + fadeSec);
      try {
        st.source.stop(now + fadeSec + 0.05);
      } catch {}

      // Одночасно запускаємо повернення Шарів 1 і 2!
      this.onUnduckNow(fadeSec + 0.8);
      return;
    }

    if (this.elementPlayState && this.elementPlayState.earlyFadeStartMs === null) {
      this.elementPlayState.earlyFadeStartMs = performance.now();
      this.elementPlayState.earlyFadeDurSec = fadeSec;
      this.elementPlayState.earlyFadeFromVol = this.audioEl.volume;
      this.elementPlayState.unduckTriggered = true;
      this.onUnduckNow(fadeSec + 0.8);
    }
  }

  stopImmediateInternal(restoreDucking = true) {
    this.activeSessionId += 1;
    if (this.bufferPlayState) {
      try { this.bufferPlayState.source.stop(); } catch {}
      try {
        this.bufferPlayState.source.disconnect();
        this.bufferPlayState.vocalEq.disconnect();
        this.bufferPlayState.envelopeGain.disconnect();
        this.bufferPlayState.userVolumeGain.disconnect();
      } catch {}
      this.bufferPlayState.source.buffer = null;
      this.bufferPlayState = null;
    }
    if (this.elementRafId) {
      cancelAnimationFrame(this.elementRafId);
      this.elementRafId = null;
    }
    if (this.elementPlayState) {
      this.audioEl.pause();
      this.elementPlayState = null;
    }
    this.activeTrigger = null;
    this.activeTrack = null;
    if (restoreDucking) {
      this.onUnduckNow(1.5);
    }
    this.onStateChange();
  }

  getDiagnostics() {
    let progressSec = 0;
    let durationSec = 0;
    if (this.bufferPlayState) {
      progressSec = Math.max(0, this.bufferPlayState.ctx.currentTime - this.bufferPlayState.startTime);
      durationSec = this.bufferPlayState.duration;
    } else if (this.elementPlayState) {
      progressSec = this.audioEl.currentTime || 0;
      durationSec = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 30;
    }

    return {
      mode: this.currentMode,
      supportsElementVolume: this.supportsElementVolume,
      isPlaying: this.isPlaying(),
      activeTriggerId: this.activeTrigger?.triggerId || null,
      activeTitle: this.activeTrack ? `${this.activeTrack.artist} — ${this.activeTrack.title}` : null,
      artworkUrl: this.activeTrack?.artworkUrl || "",
      attributionUrl: this.activeTrack?.attributionUrl || "",
      isManual: this.activeIsManual,
      progressSec,
      durationSec,
      lastWarning: this.lastWarning
    };
  }
}
