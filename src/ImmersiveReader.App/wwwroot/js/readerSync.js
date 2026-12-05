/**
 * readerSync.js
 * Відстежує позицію читання у режимі вертикального скролу:
 * - IntersectionObserver для зони фокусу 25%..45% висоти в'юпорту (rootMargin: "-25% 0px -55% 0px").
 * - Вибір активного абзацу серед кандидатів за опорною лінією 35vh від верху екрана.
 * - Швидкісно-адаптивний дебаунс: ~500 мс при спокійному читанні (< 450 px/s) та 2200 мс при швидкому гортанні.
 * - Клік по абзацу синхронізує сцену миттєво (0 мс).
 */

const CALM_DEBOUNCE_MS = 500;
const FAST_SCROLL_DEBOUNCE_MS = 2200;
const FAST_VELOCITY_THRESHOLD_PX_S = 450;

export class ReaderSync {
  /**
   * @param {{
   *   paragraphElements: HTMLElement[],
   *   onParagraphCommitted: (index: number, source: string) => void,
   *   onTelemetryChange?: () => void
   * }} options
   */
  constructor({ paragraphElements, onParagraphCommitted, onTelemetryChange = () => {} }) {
    this.elements = paragraphElements;
    this.onParagraphCommitted = onParagraphCommitted;
    this.onTelemetryChange = onTelemetryChange;

    /** @type {Set<HTMLElement>} */
    this.intersecting = new Set();
    this.observer = null;

    this.committedIndex = 0;
    this.candidateIndex = 0;
    this.debounceTimer = null;
    this.activeDebounceMs = CALM_DEBOUNCE_MS;

    this.lastScrollY = window.scrollY;
    this.lastScrollTimeMs = performance.now();
    this.velocityPxPerSec = 0;
    this.velocityDecayTimer = null;

    this.boundOnScroll = this.handleScroll.bind(this);
    this.boundOnResize = this.handleResize.bind(this);
  }

  start() {
    this.setupObserver();
    window.addEventListener("scroll", this.boundOnScroll, { passive: true });
    window.addEventListener("resize", this.boundOnResize, { passive: true });

    // Початкова синхронізація без затримки
    const initial = this.pickActiveParagraphIndex();
    this.commitImmediately(initial, "init");
  }

  destroy() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.velocityDecayTimer) {
      clearTimeout(this.velocityDecayTimer);
      this.velocityDecayTimer = null;
    }
    window.removeEventListener("scroll", this.boundOnScroll);
    window.removeEventListener("resize", this.boundOnResize);
  }

  setupObserver() {
    if (this.observer) {
      this.observer.disconnect();
    }
    this.intersecting.clear();

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.intersecting.add(entry.target);
          } else {
            this.intersecting.delete(entry.target);
          }
        }
        this.evaluateAndSchedule();
      },
      {
        root: null,
        // Вікно фокусу: від 25% до 45% висоти екрана (відрізаємо 25% зверху та 55% знизу)
        rootMargin: "-25% 0px -55% 0px",
        threshold: [0, 0.25, 0.5, 0.75, 1.0]
      }
    );

    for (const el of this.elements) {
      this.observer.observe(el);
    }
  }

  handleResize() {
    this.evaluateAndSchedule();
  }

  handleScroll() {
    const now = performance.now();
    const dy = Math.abs(window.scrollY - this.lastScrollY);
    const dtSec = Math.max(0.008, (now - this.lastScrollTimeMs) / 1000);
    const instantVelocity = dy / dtSec;

    // Експоненційне згладжування швидкості скролу
    this.velocityPxPerSec = this.velocityPxPerSec * 0.55 + instantVelocity * 0.45;
    this.lastScrollY = window.scrollY;
    this.lastScrollTimeMs = now;

    if (this.velocityDecayTimer) {
      clearTimeout(this.velocityDecayTimer);
    }
    this.velocityDecayTimer = setTimeout(() => {
      this.velocityPxPerSec = 0;
      this.onTelemetryChange();
    }, 180);

    this.evaluateAndSchedule();
  }

  /**
   * Обирає абзац, який перетинає лінію 35vh (або найближчий до неї серед кандидатів).
   */
  pickActiveParagraphIndex() {
    const focusLineY = window.innerHeight * 0.35;
    const pool = this.intersecting.size > 0 ? Array.from(this.intersecting) : this.elements;

    let bestIndex = this.committedIndex;
    let bestDistance = Infinity;

    for (const el of pool) {
      const idx = Number(el.dataset.paragraphIndex);
      if (!Number.isInteger(idx)) continue;
      const rect = el.getBoundingClientRect();

      // Пріоритет 1: абзац безпосередньо містить лінію 35vh
      if (rect.top <= focusLineY && rect.bottom >= focusLineY) {
        return idx;
      }

      // Пріоритет 2: мінімальна відстань центру абзацу до лінії 35vh
      const center = (rect.top + rect.bottom) * 0.5;
      const dist = Math.abs(center - focusLineY);
      if (dist < bestDistance) {
        bestDistance = dist;
        bestIndex = idx;
      }
    }

    return bestIndex;
  }

  evaluateAndSchedule() {
    const nextCandidate = this.pickActiveParagraphIndex();
    this.candidateIndex = nextCandidate;

    const isFast = this.velocityPxPerSec >= FAST_VELOCITY_THRESHOLD_PX_S;
    const targetDebounce = isFast ? FAST_SCROLL_DEBOUNCE_MS : CALM_DEBOUNCE_MS;
    this.activeDebounceMs = targetDebounce;

    if (nextCandidate === this.committedIndex && !isFast) {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      this.onTelemetryChange();
      return;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const settledIndex = this.pickActiveParagraphIndex();
      this.candidateIndex = settledIndex;
      if (settledIndex !== this.committedIndex) {
        this.committedIndex = settledIndex;
        this.onParagraphCommitted(settledIndex, "scroll");
      }
      this.onTelemetryChange();
    }, targetDebounce);

    this.onTelemetryChange();
  }

  commitImmediately(index, source = "click") {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.candidateIndex = index;
    this.committedIndex = index;
    this.onParagraphCommitted(index, source);
    this.onTelemetryChange();
  }

  getDiagnostics() {
    return {
      committedIndex: this.committedIndex,
      candidateIndex: this.candidateIndex,
      isDebouncing: Boolean(this.debounceTimer),
      activeDebounceMs: this.activeDebounceMs,
      velocityPxPerSec: Math.round(this.velocityPxPerSec)
    };
  }
}
