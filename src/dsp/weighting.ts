import { SplResponseMode, WeightingMode } from '../types';

/**
 * Nominal digital-to-SPL baseline before user per-microphone calibration offset.
 * Standard MEMS / USB measurement microphone convention: -26 dBFS RMS = 94.0 dB SPL (0 dBFS RMS = 120.0 dB SPL).
 */
export const NOMINAL_DBFS_TO_SPL_OFFSET_DB = 120.0;

// IEC 61672-1 exact analog pole frequencies (Hz)
const F1 = 20.598997;
const F2 = 107.65265;
const F3 = 737.86223;
const F4 = 12194.217;

function rawRa(f: number): number {
  const fSq = f * f;
  if (fSq <= 0) return 1e-12;
  const num = F4 * F4 * fSq * fSq;
  const den =
    (fSq + F1 * F1) *
    Math.sqrt((fSq + F2 * F2) * (fSq + F3 * F3)) *
    (fSq + F4 * F4);
  return num / den;
}

function rawRc(f: number): number {
  const fSq = f * f;
  if (fSq <= 0) return 1e-12;
  const num = F4 * F4 * fSq;
  const den = (fSq + F1 * F1) * (fSq + F4 * F4);
  return num / den;
}

const A_NORM_1KHZ = 20.0 * Math.log10(rawRa(1000.0)); // ~ -2.000 dB -> subtracted so A(1000 Hz) = 0.00 dB
const C_NORM_1KHZ = 20.0 * Math.log10(rawRc(1000.0)); // ~ -0.062 dB -> subtracted so C(1000 Hz) = 0.00 dB

/**
 * Exact IEC 61672-1 spectral weighting gain in dB at frequency freqHz.
 */
export function computeWeightingGainDb(freqHz: number, mode: WeightingMode): number {
  if (mode === 'Z') return 0.0;
  if (freqHz <= 1.0) return -120.0;
  if (mode === 'A') {
    return 20.0 * Math.log10(rawRa(freqHz)) - A_NORM_1KHZ;
  }
  return 20.0 * Math.log10(rawRc(freqHz)) - C_NORM_1KHZ;
}

interface BiquadSection {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

interface BiquadState {
  z1: number;
  z2: number;
}

function designDoublePoleHighPass(fPoleHz: number, sampleRate: number): BiquadSection {
  const K = Math.tan((Math.PI * Math.min(fPoleHz, sampleRate * 0.45)) / sampleRate);
  const norm = 1.0 / ((1.0 + K) * (1.0 + K));
  return {
    b0: norm,
    b1: -2.0 * norm,
    b2: norm,
    a1: 2.0 * (K * K - 1.0) * norm,
    a2: (1.0 - K) * (1.0 - K) * norm,
  };
}

function designDoublePoleLowPass(fPoleHz: number, sampleRate: number): BiquadSection {
  const clampedF = Math.min(fPoleHz, sampleRate * 0.46);
  const K = Math.tan((Math.PI * clampedF) / sampleRate);
  const K2 = K * K;
  const norm = 1.0 / ((1.0 + K) * (1.0 + K));
  return {
    b0: K2 * norm,
    b1: 2.0 * K2 * norm,
    b2: K2 * norm,
    a1: 2.0 * (K2 - 1.0) * norm,
    a2: (1.0 - K) * (1.0 - K) * norm,
  };
}

function designTwoRealPolesHighPass(
  fPoleAHz: number,
  fPoleBHz: number,
  sampleRate: number,
): BiquadSection {
  const Ka = Math.tan((Math.PI * Math.min(fPoleAHz, sampleRate * 0.45)) / sampleRate);
  const Kb = Math.tan((Math.PI * Math.min(fPoleBHz, sampleRate * 0.45)) / sampleRate);
  const a0 = (1.0 + Ka) * (1.0 + Kb);
  const invA0 = 1.0 / a0;
  return {
    b0: invA0,
    b1: -2.0 * invA0,
    b2: invA0,
    a1: (2.0 * Ka * Kb - 2.0) * invA0,
    a2: (1.0 - Ka) * (1.0 - Kb) * invA0,
  };
}

function evaluateCascadeMagAtFreq(
  sections: BiquadSection[],
  freqHz: number,
  sampleRate: number,
): number {
  const w = (2.0 * Math.PI * freqHz) / sampleRate;
  const cos1 = Math.cos(w);
  const sin1 = Math.sin(w);
  const cos2 = Math.cos(2.0 * w);
  const sin2 = Math.sin(2.0 * w);

  let totalMag = 1.0;
  for (const s of sections) {
    const numR = s.b0 + s.b1 * cos1 + s.b2 * cos2;
    const numI = -(s.b1 * sin1 + s.b2 * sin2);
    const denR = 1.0 + s.a1 * cos1 + s.a2 * cos2;
    const denI = -(s.a1 * sin1 + s.a2 * sin2);
    const numMag = Math.hypot(numR, numI);
    const denMag = Math.max(1e-15, Math.hypot(denR, denI));
    totalMag *= numMag / denMag;
  }
  return totalMag;
}

export function designWeightingFilterCascade(
  mode: WeightingMode,
  sampleRate: number,
): BiquadSection[] {
  if (mode === 'Z') {
    return [];
  }

  const sections: BiquadSection[] = [
    designDoublePoleHighPass(F1, sampleRate),
    designDoublePoleLowPass(F4, sampleRate),
  ];

  if (mode === 'A') {
    sections.push(designTwoRealPolesHighPass(F2, F3, sampleRate));
  }

  const mag1k = evaluateCascadeMagAtFreq(sections, 1000.0, sampleRate);
  if (mag1k > 1e-12 && sections.length > 0) {
    const g = 1.0 / mag1k;
    sections[0] = {
      ...sections[0],
      b0: sections[0].b0 * g,
      b1: sections[0].b1 * g,
      b2: sections[0].b2 * g,
    };
  }
  return sections;
}

export interface SplFrameReading {
  currentDb: number;
  minDb: number;
  maxDb: number;
  leqDb: number;
  peakDb: number;
  weightedDbfs: number;
  rawDbfs: number;
  isClipping: boolean;
}

/**
 * Stateful IEC 61672 real-time SPL integrator supporting A/C/Z weighting and Fast/Slow/Impulse time constants.
 */
export class SplRealtimeProcessor {
  private sampleRate = 48000;
  private weighting: WeightingMode = 'A';
  private response: SplResponseMode = 'fast';
  private sections: BiquadSection[] = [];
  private states: BiquadState[] = [];

  private expMeanSquare = 0;
  private initialized = false;
  private processedSamples = 0;
  private minDb = Infinity;
  private maxDb = -Infinity;
  private peakDb = -Infinity;
  private leqEnergySum = 0;
  private leqSampleCount = 0;

  constructor(
    sampleRate = 48000,
    weighting: WeightingMode = 'A',
    response: SplResponseMode = 'fast',
  ) {
    this.configure(sampleRate, weighting, response);
  }

  configure(
    sampleRate: number,
    weighting: WeightingMode,
    response: SplResponseMode,
  ): void {
    const rateChanged = this.sampleRate !== sampleRate;
    const weightChanged = this.weighting !== weighting;
    this.sampleRate = sampleRate;
    this.weighting = weighting;
    this.response = response;

    if (
      rateChanged ||
      weightChanged ||
      (weighting !== 'Z' && this.sections.length === 0)
    ) {
      this.sections = designWeightingFilterCascade(weighting, sampleRate);
      this.states = this.sections.map(() => ({ z1: 0, z2: 0 }));
      if (rateChanged || weightChanged) {
        // Clear old weighting's integrated energy so switching Z -> A does not decay slowly from old bass level
        this.expMeanSquare = 0;
        this.initialized = false;
        this.processedSamples = 0;
      }
    }
  }

  resetStats(): void {
    this.minDb = Infinity;
    this.maxDb = -Infinity;
    this.peakDb = -Infinity;
    this.leqEnergySum = 0;
    this.leqSampleCount = 0;
    this.processedSamples = 0;
  }

  clearPeak(): void {
    this.peakDb = -Infinity;
  }

  /**
   * Processes a block of mono Float32 PCM samples and returns updated SPL metrics.
   */
  processBlock(samples: Float32Array, totalOffsetDb: number): SplFrameReading {
    const n = samples.length;
    if (n === 0) {
      return {
        currentDb: 0,
        minDb: 0,
        maxDb: 0,
        leqDb: 0,
        peakDb: 0,
        weightedDbfs: -120,
        rawDbfs: -120,
        isClipping: false,
      };
    }

    let dc = 0;
    if (this.weighting === 'Z') {
      for (let i = 0; i < n; i++) dc += samples[i];
      dc /= n;
    }

    const sr = this.sampleRate;
    const tauRise =
      this.response === 'fast' ? 0.125 : this.response === 'slow' ? 1.0 : 0.035;
    const tauDecay =
      this.response === 'fast' ? 0.125 : this.response === 'slow' ? 1.0 : 1.5;

    const alphaRise = 1.0 - Math.exp(-1.0 / (sr * tauRise));
    const alphaDecay = 1.0 - Math.exp(-1.0 / (sr * tauDecay));

    let rawSqSum = 0;
    let maxAbsRaw = 0;
    let maxInstantWeightedSq = 0;
    let blockWeightedSqSum = 0;

    // First run samples through the IIR weighting cascade
    const weightedSqBuf = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const raw = samples[i] - dc;
      const absR = Math.abs(raw);
      if (absR > maxAbsRaw) maxAbsRaw = absR;
      rawSqSum += raw * raw;

      let y = raw;
      for (let sIdx = 0; sIdx < this.sections.length; sIdx++) {
        const sec = this.sections[sIdx];
        const st = this.states[sIdx];
        const out = sec.b0 * y + st.z1;
        st.z1 = sec.b1 * y - sec.a1 * out + st.z2;
        st.z2 = sec.b2 * y - sec.a2 * out;
        y = out;
      }

      const ySq = y * y;
      weightedSqBuf[i] = ySq;
      blockWeightedSqSum += ySq;
      if (ySq > maxInstantWeightedSq) {
        maxInstantWeightedSq = ySq;
      }
    }

    let ems = this.expMeanSquare;
    // Seed exponential integrator only once non-zero signal arrives (avoids startup zero-padding bias)
    if (!this.initialized && blockWeightedSqSum > 0) {
      ems = blockWeightedSqSum / n;
      this.initialized = true;
    }

    if (this.initialized) {
      for (let i = 0; i < n; i++) {
        const ySq = weightedSqBuf[i];
        const alpha = ySq > ems ? alphaRise : alphaDecay;
        ems += alpha * (ySq - ems);
      }
    }

    this.expMeanSquare = ems;
    this.processedSamples += n;

    // Ignore leading hardware warmup all-zero blocks before accumulating Leq or latching minDb
    if (this.initialized) {
      this.leqEnergySum += blockWeightedSqSum;
      this.leqSampleCount += n;
    }

    const floorPower = 1e-12; // -120 dBFS floor
    const currentDbfs = 10.0 * Math.log10(Math.max(floorPower, ems));
    const rawDbfs = 10.0 * Math.log10(Math.max(floorPower, rawSqSum / n));
    const leqDbfs =
      10.0 *
      Math.log10(
        Math.max(floorPower, this.leqEnergySum / Math.max(1, this.leqSampleCount)),
      );

    // True instantaneous IEC 61672 L_peak: 0 dBFS peak (|y| = 1.0) = totalOffsetDb (+3.01 dB above sine RMS)
    const blockPeakSpl = Math.max(
      0,
      10.0 * Math.log10(Math.max(floorPower, maxInstantWeightedSq)) + totalOffsetDb,
    );

    const currentSpl = Math.max(0, currentDbfs + totalOffsetDb);
    const leqSpl = Math.max(0, leqDbfs + totalOffsetDb);

    // Wait 120 ms of valid non-zero audio for biquad & hardware ADC warmup before latching minDb/maxDb
    const warmupThresholdSamples = Math.round(sr * 0.12);
    if (this.initialized && this.processedSamples >= warmupThresholdSamples) {
      if (currentSpl < this.minDb) this.minDb = currentSpl;
      if (currentSpl > this.maxDb) this.maxDb = currentSpl;
    }
    if (this.initialized) {
      if (currentSpl > this.peakDb) this.peakDb = currentSpl;
      if (blockPeakSpl > this.peakDb) this.peakDb = blockPeakSpl;
    }

    return {
      currentDb: currentSpl,
      minDb: Number.isFinite(this.minDb) ? this.minDb : currentSpl,
      maxDb: Number.isFinite(this.maxDb) ? this.maxDb : currentSpl,
      leqDb: leqSpl,
      peakDb: Number.isFinite(this.peakDb) ? this.peakDb : Math.max(currentSpl, blockPeakSpl),
      weightedDbfs: currentDbfs,
      rawDbfs,
      isClipping: maxAbsRaw >= 0.995,
    };
  }
}
