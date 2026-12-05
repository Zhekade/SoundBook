/**
 * loopSampler.js
 * - Завантажує аудіофайли згідно з wwwroot/audio/manifest.json.
 * - Одноразово запікає 1.5с equal-power кросфейд прямо в моно AudioBuffer при декодуванні,
 *   щоб source.loop = true грав семпл-точно без таймерів і тротлінгу фонових вкладок.
 * - Веде LRU-кеш на 5 декодованих буферів із закріпленням (refCount > 0) активних голосів.
 */

export class LoopSampler {
  constructor(maxEntries = 5, loopCrossfadeSec = 1.5) {
    this.maxEntries = maxEntries;
    this.loopCrossfadeSec = loopCrossfadeSec;
    /** @type {Map<string, { key: string, buffer: AudioBuffer, refCount: number }>} */
    this.cache = new Map();
    /** @type {Map<string, Promise<AudioBuffer | null>>} */
    this.inflightLoads = new Map();
    /** @type {Set<string>} */
    this.missingAssets = new Set();
    this.manifest = null;
  }

  async loadManifest(url = "/audio/manifest.json") {
    if (this.manifest) return this.manifest;
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Не вдалося завантажити ${url}: HTTP ${resp.status}`);
    }
    this.manifest = await resp.json();
    return this.manifest;
  }

  getEnvMeta(tag) {
    return this.manifest?.env?.[tag] || null;
  }

  getMoodMeta(theme) {
    return this.manifest?.mood?.[theme] || null;
  }

  /**
   * Створює новий моно AudioBuffer із запеченим equal-power швом довжиною crossfadeSec.
   */
  bakeSeamlessLoop(ctx, decodedBuffer) {
    const sr = decodedBuffer.sampleRate;
    const len = decodedBuffer.length;
    const channels = decodedBuffer.numberOfChannels;

    // Зведення у моно (1 канал) для економії RAM
    const mono = new Float32Array(len);
    if (channels === 1) {
      mono.set(decodedBuffer.getChannelData(0));
    } else {
      const scale = 1 / channels;
      for (let ch = 0; ch < channels; ch++) {
        const chData = decodedBuffer.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          mono[i] += chData[i] * scale;
        }
      }
    }

    const fadeSamples = Math.min(
      Math.floor(this.loopCrossfadeSec * sr),
      Math.floor(len * 0.25)
    );

    if (fadeSamples < 64) {
      const simpleBuf = ctx.createBuffer(1, len, sr);
      simpleBuf.getChannelData(0).set(mono);
      return simpleBuf;
    }

    const outLen = len - fadeSamples;
    const baked = ctx.createBuffer(1, outLen, sr);
    const out = baked.getChannelData(0);

    // Копіюємо основне тіло [N .. L - N - 1] -> [0 .. L - 2N - 1]
    out.set(mono.subarray(fadeSamples, len - fadeSamples), 0);

    // Склеюємо останні N семплів хвоста [L - N .. L - 1] з початком [0 .. N - 1]
    // При k=0: cos(0)=1, sin(0)=0 -> точне продовження mono[L - N - 1]
    // При k=N-1 -> wrap на index 0: cos->0, sin->1 -> точний перехід у out[0] = mono[N]
    const seamStart = outLen - fadeSamples;
    for (let k = 0; k < fadeSamples; k++) {
      const phase = (k / fadeSamples) * Math.PI * 0.5;
      out[seamStart + k] =
        mono[len - fadeSamples + k] * Math.cos(phase) +
        mono[k] * Math.sin(phase);
    }

    return baked;
  }

  touchEntry(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry;
  }

  evictUnpinnedIfNeeded() {
    if (this.cache.size <= this.maxEntries) return;
    for (const [key, entry] of this.cache.entries()) {
      if (this.cache.size <= this.maxEntries) break;
      if (entry.refCount === 0) {
        this.cache.delete(key);
      }
    }
  }

  async fetchAndDecodeFirstAvailable(ctx, key, sources) {
    if (!sources || sources.length === 0) {
      return null;
    }

    for (const src of sources) {
      try {
        const resp = await fetch(src);
        if (!resp.ok) continue;
        const arrayBuffer = await resp.arrayBuffer();
        if (arrayBuffer.byteLength < 128) continue;
        const rawBuffer = await ctx.decodeAudioData(arrayBuffer);
        this.missingAssets.delete(key);
        return this.bakeSeamlessLoop(ctx, rawBuffer);
      } catch {
        // Пробуємо наступний формат зі списку sources (.m4a -> .mp3)
      }
    }

    if (!this.missingAssets.has(key)) {
      this.missingAssets.add(key);
      console.warn(
        `[loopSampler] Аудіофайл для тегу "${key}" відсутній (${sources.join(", ")}) -> перехід на fallbackSynth`
      );
    }
    return null;
  }

  async acquireBuffer(ctx, category, tag) {
    const cacheKey = `${category}:${tag}`;
    const existing = this.touchEntry(cacheKey);
    if (existing) {
      existing.refCount += 1;
      return existing;
    }

    // Якщо вже знаємо у цій сесії, що файлу на диску немає — не спамимо повторними 404 на кожен скрол
    if (this.missingAssets.has(cacheKey)) {
      return null;
    }

    const meta = category === "env" ? this.getEnvMeta(tag) : this.getMoodMeta(tag);
    if (!meta || !Array.isArray(meta.sources) || meta.sources.length === 0) {
      return null;
    }

    let loadPromise = this.inflightLoads.get(cacheKey);
    if (!loadPromise) {
      loadPromise = this.fetchAndDecodeFirstAvailable(ctx, cacheKey, meta.sources).finally(() => {
        this.inflightLoads.delete(cacheKey);
      });
      this.inflightLoads.set(cacheKey, loadPromise);
    }

    const bakedBuffer = await loadPromise;
    if (!bakedBuffer) return null;

    // Перевіряємо, чи паралельний запит уже поклав у кеш
    const raceEntry = this.touchEntry(cacheKey);
    if (raceEntry) {
      raceEntry.refCount += 1;
      return raceEntry;
    }

    const newEntry = { key: cacheKey, buffer: bakedBuffer, refCount: 1 };
    this.cache.set(cacheKey, newEntry);
    this.evictUnpinnedIfNeeded();
    return newEntry;
  }

  /**
   * Повертає активний голос із файлу або null (якщо файл відсутній і треба fallbackSynth).
   */
  async createSampleVoice(ctx, category, tag, destinationNode) {
    const entry = await this.acquireBuffer(ctx, category, tag);
    if (!entry) return null;

    const source = ctx.createBufferSource();
    source.buffer = entry.buffer;
    source.loop = true;

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0;

    source.connect(voiceGain);
    voiceGain.connect(destinationNode);

    const startOffset = entry.buffer.duration > 1.0
      ? Math.random() * (entry.buffer.duration * 0.7)
      : 0;
    source.start(0, startOffset);

    let disposed = false;
    return {
      tag,
      sourceType: "file",
      voiceGain,
      stopAndDispose: () => {
        if (disposed) return;
        disposed = true;
        try { source.stop(); } catch {}
        try { source.disconnect(); voiceGain.disconnect(); } catch {}
        entry.refCount = Math.max(0, entry.refCount - 1);
        this.evictUnpinnedIfNeeded();
      }
    };
  }

  getCacheDiagnostics() {
    let pinnedCount = 0;
    const keys = [];
    for (const [key, entry] of this.cache.entries()) {
      if (entry.refCount > 0) pinnedCount += 1;
      keys.push(`${key.split(":")[1]}(pin:${entry.refCount})`);
    }
    return {
      size: this.cache.size,
      maxEntries: this.maxEntries,
      pinnedCount,
      keys,
      missingAssets: Array.from(this.missingAssets)
    };
  }
}
