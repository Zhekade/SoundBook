/**
 * Легкий резервний синтезатор (використовується ВИКЛЮЧНО тоді, коли локальний аудіофайл у wwwroot/audio відсутній).
 * Повертає уніфікований інтерфейс голосу, сумісний із loopSampler.
 */

const noiseBufferMap = new WeakMap();

function getSharedPinkNoiseBuffer(ctx) {
  if (noiseBufferMap.has(ctx)) {
    return noiseBufferMap.get(ctx);
  }

  const sr = ctx.sampleRate;
  const totalSec = 6.0;
  const crossfadeSec = 1.0;
  const rawLen = Math.floor(totalSec * sr);
  const fadeSamples = Math.floor(crossfadeSec * sr);
  const raw = new Float32Array(rawLen);

  // Генерація м'якого рожевого шуму (алгоритм Paul Kellet)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < rawLen; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.035;
    b6 = white * 0.115926;
  }

  // Запікання безшовного переходу країв, щоб loop=true не клацав
  const outLen = rawLen - fadeSamples;
  const buffer = ctx.createBuffer(1, outLen, sr);
  const out = buffer.getChannelData(0);
  out.set(raw.subarray(fadeSamples, rawLen - fadeSamples), 0);

  const seamOffset = outLen - fadeSamples;
  for (let k = 0; k < fadeSamples; k++) {
    const phase = (k / fadeSamples) * Math.PI * 0.5;
    out[seamOffset + k] = raw[rawLen - fadeSamples + k] * Math.cos(phase) + raw[k] * Math.sin(phase);
  }

  noiseBufferMap.set(ctx, buffer);
  return buffer;
}

const ENV_PROFILES = {
  rain_light: { filterType: "bandpass", freq: 1350, q: 0.7, baseGain: 0.55 },
  rain_heavy: { filterType: "bandpass", freq: 1100, q: 0.55, baseGain: 0.75 },
  thunderstorm: { filterType: "lowpass", freq: 240, q: 1.2, baseGain: 0.85, lfoHz: 0.11, lfoDepth: 110 },
  wind_howling: { filterType: "bandpass", freq: 440, q: 4.2, baseGain: 0.65, lfoHz: 0.16, lfoDepth: 190 },
  city_traffic: { filterType: "lowpass", freq: 310, q: 0.8, baseGain: 0.60, lfoHz: 0.09, lfoDepth: 90 },
  river_stream: { filterType: "bandpass", freq: 820, q: 0.9, baseGain: 0.55 },
  forest_day: { filterType: "bandpass", freq: 1800, q: 1.1, baseGain: 0.35 },
  night_crickets: { filterType: "bandpass", freq: 3600, q: 6.0, baseGain: 0.22 },
  fireplace: { filterType: "lowpass", freq: 460, q: 0.9, baseGain: 0.60 },
  scifi_hum: { filterType: "lowpass", freq: 140, q: 3.5, baseGain: 0.65 }
};

const MOOD_CHORDS = {
  calm_cozy: [130.81, 196.00, 246.94],
  melancholy_drama: [110.00, 164.81, 246.94],
  mystery_tension: [146.83, 220.00, 233.08],
  retro_synthwave: [174.61, 220.00, 261.63],
  action_chase: [82.41, 164.81, 246.94]
};

export function createFallbackEnvVoice(ctx, tag, destinationNode) {
  const profile = ENV_PROFILES[tag] || { filterType: "lowpass", freq: 600, q: 0.7, baseGain: 0.45 };
  const source = ctx.createBufferSource();
  source.buffer = getSharedPinkNoiseBuffer(ctx);
  source.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = profile.filterType;
  filter.frequency.value = profile.freq;
  filter.Q.value = profile.q;

  const trimGain = ctx.createGain();
  trimGain.gain.value = profile.baseGain;

  const voiceGain = ctx.createGain();
  voiceGain.gain.value = 0;

  let lfo = null;
  let lfoGain = null;
  if (profile.lfoHz && profile.lfoDepth) {
    lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = profile.lfoHz;
    lfoGain = ctx.createGain();
    lfoGain.gain.value = profile.lfoDepth;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();
  }

  source.connect(filter);
  filter.connect(trimGain);
  trimGain.connect(voiceGain);
  voiceGain.connect(destinationNode);
  source.start(0, Math.random() * 4.0);

  let disposed = false;
  return {
    tag,
    sourceType: "fallbackSynth",
    voiceGain,
    stopAndDispose() {
      if (disposed) return;
      disposed = true;
      try { source.stop(); } catch {}
      try { if (lfo) lfo.stop(); } catch {}
      try { source.disconnect(); filter.disconnect(); trimGain.disconnect(); voiceGain.disconnect(); } catch {}
    }
  };
}

export function createFallbackMoodVoice(ctx, theme, destinationNode) {
  const freqs = MOOD_CHORDS[theme] || [130.81, 196.00, 261.63];
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 540;
  filter.Q.value = 0.7;

  const voiceGain = ctx.createGain();
  voiceGain.gain.value = 0;

  const oscillators = freqs.map((freq, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx === 0 ? "sine" : "triangle";
    osc.frequency.value = freq;
    osc.detune.value = (idx - 1) * 4;
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.08 / freqs.length;
    osc.connect(oscGain);
    oscGain.connect(filter);
    osc.start();
    return { osc, oscGain };
  });

  filter.connect(voiceGain);
  voiceGain.connect(destinationNode);

  let disposed = false;
  return {
    tag: theme,
    sourceType: "fallbackSynth",
    voiceGain,
    stopAndDispose() {
      if (disposed) return;
      disposed = true;
      for (const item of oscillators) {
        try { item.osc.stop(); item.osc.disconnect(); item.oscGain.disconnect(); } catch {}
      }
      try { filter.disconnect(); voiceGain.disconnect(); } catch {}
    }
  };
}
