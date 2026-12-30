import { FrequencyCurvePoint, OctaveResolution } from '../types';

const resolutionDenominator: Record<Exclude<OctaveResolution, 'raw'>, number> = {
  '1/3': 3,
  '1/6': 6,
  '1/12': 12,
  '1/24': 24,
};

const bandCenterCache = new Map<string, Float64Array>();

/**
 * Generates exact IEC 61260 / ANSI S1.11 fractional-octave center frequencies
 * between minHz (20 Hz) and maxHz (20,000 Hz) anchored at 1000 Hz.
 */
export function getFractionalOctaveCenters(
  resolution: Exclude<OctaveResolution, 'raw'>,
  minHz = 20,
  maxHz = 20000,
): Float64Array {
  const key = `${resolution}:${minHz}:${maxHz}`;
  const existing = bandCenterCache.get(key);
  if (existing) return existing;

  const b = resolutionDenominator[resolution];
  const minIndex = Math.ceil(b * Math.log2(minHz / 1000));
  const maxIndex = Math.floor(b * Math.log2(maxHz / 1000));

  const list: number[] = [];
  for (let idx = minIndex; idx <= maxIndex; idx++) {
    const fc = 1000 * Math.pow(2, idx / b);
    if (fc >= minHz * 0.98 && fc <= maxHz * 1.02) {
      list.push(fc);
    }
  }
  const arr = Float64Array.from(list);
  bandCenterCache.set(key, arr);
  return arr;
}

/**
 * Linear interpolation of narrowband power spectrum at arbitrary frequency fHz.
 */
function interpolatePowerAtFreq(
  powerBins: Float64Array,
  binWidthHz: number,
  fHz: number,
): number {
  const exactBin = fHz / binWidthHz;
  const i0 = Math.max(1, Math.min(powerBins.length - 1, Math.floor(exactBin)));
  const i1 = Math.min(powerBins.length - 1, i0 + 1);
  const frac = Math.max(0, Math.min(1, exactBin - i0));
  return powerBins[i0] * (1 - frac) + powerBins[i1] * frac;
}

/**
 * Aggregates a single-sided FFT power spectrum into fractional-octave bands (1/3, 1/6, 1/12, 1/24)
 * or log-thinned Raw narrowband bins across 20 Hz - 20 kHz.
 *
 * Uses proportional-bandwidth mean power density scaled so a flat white/pink spectrum or pure tone
 * yields consistent dB readings across resolutions, and smoothly interpolates low-frequency bins
 * when FFT bin width exceeds fractional band width.
 */
export function aggregateSpectrumToOctaveBands(
  powerBins: Float64Array,
  sampleRate: number,
  fftSize: number,
  resolution: OctaveResolution,
  minHz = 20,
  maxHz = 20000,
): { freqsHz: Float64Array; powerValues: Float64Array } {
  const binWidthHz = sampleRate / fftSize;
  const nyquist = Math.min(maxHz, sampleRate * 0.48);

  if (resolution === 'raw') {
    // Select up to ~360 log-spaced FFT bins across [20 Hz, nyquist] for crisp real-time rendering
    const startBin = Math.max(1, Math.ceil(minHz / binWidthHz));
    const endBin = Math.min(powerBins.length - 1, Math.floor(nyquist / binWidthHz));
    const freqs: number[] = [];
    const powers: number[] = [];

    let k = startBin;
    while (k <= endBin) {
      const f = k * binWidthHz;
      // Group dense high-frequency bins proportionally so all FFT energy is represented without aliasing
      const nextF = Math.max(f + binWidthHz, f * 1.018);
      const nextK = Math.min(endBin + 1, Math.max(k + 1, Math.round(nextF / binWidthHz)));
      let sumP = 0;
      for (let j = k; j < nextK; j++) {
        sumP += powerBins[j];
      }
      freqs.push(f);
      powers.push(sumP / (nextK - k));
      k = nextK;
    }

    return {
      freqsHz: Float64Array.from(freqs),
      powerValues: Float64Array.from(powers),
    };
  }

  const b = resolutionDenominator[resolution];
  const halfBandFactor = Math.pow(2, 1 / (2 * b));
  const centers = getFractionalOctaveCenters(resolution, minHz, nyquist);
  const outPower = new Float64Array(centers.length);

  for (let i = 0; i < centers.length; i++) {
    const fc = centers[i];
    const fLow = fc / halfBandFactor;
    const fHigh = Math.min(nyquist, fc * halfBandFactor);

    const kLow = Math.max(1, Math.ceil(fLow / binWidthHz));
    const kHigh = Math.min(powerBins.length - 1, Math.floor(fHigh / binWidthHz));

    if (kHigh >= kLow + 1) {
      // Sum power in band for RTA band-SPL accuracy (summing tonal/pink-noise energy per band)
      // Wait: for RTA pink-noise flatness, summing power across proportional bandwidth makes pink noise flat!
      // Let's sum power across the exact fractional bandwidth (integral of PSD * df):
      // powerBins[k] is power per bin (width = binWidthHz), so total band power = sum(powerBins[k]) * (bandwidth_correction)
      let sum = 0;
      for (let k = kLow; k <= kHigh; k++) {
        sum += powerBins[k];
      }
      const coveredBins = kHigh - kLow + 1;
      const exactBandBins = Math.max(1.0, (fHigh - fLow) / binWidthHz);
      outPower[i] = (sum / coveredBins) * exactBandBins;
    } else {
      // Sub-bin fractional bandwidth at low frequencies: sample 3 points across [fLow, fHigh]
      const pLow = interpolatePowerAtFreq(powerBins, binWidthHz, fLow);
      const pMid = interpolatePowerAtFreq(powerBins, binWidthHz, fc);
      const pHigh = interpolatePowerAtFreq(powerBins, binWidthHz, fHigh);
      const avgBinPower = 0.25 * pLow + 0.5 * pMid + 0.25 * pHigh;
      const exactBandBins = Math.min(1.0, Math.max(0.25, (fHigh - fLow) / binWidthHz));
      // Keep pure-tone & broadband continuity with higher bins
      outPower[i] = avgBinPower * Math.max(1.0, exactBandBins);
    }
  }

  return {
    freqsHz: centers,
    powerValues: outPower,
  };
}

/**
 * Fractional-octave psychoacoustic smoothing of a transfer-function magnitude curve (e.g. sweep response).
 * Unlike RTA band power summation, transfer function smoothing averages energy density so a 0 dB flat
 * system remains 0 dB flat across 20 Hz - 20 kHz!
 */
export function smoothTransferFunctionOctave(
  freqsHz: Float64Array,
  magLinearSq: Float64Array,
  targetGridHz: Float64Array,
  octaveFraction = 6,
): FrequencyCurvePoint[] {
  const halfSpan = Math.pow(2, 1 / (2 * octaveFraction));
  const out: FrequencyCurvePoint[] = new Array(targetGridHz.length);
  const n = freqsHz.length;

  // Binary search helper
  const findLowerIndex = (targetF: number): number => {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (freqsHz[mid] < targetF) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  for (let i = 0; i < targetGridHz.length; i++) {
    const fc = targetGridHz[i];
    const fLo = fc / halfSpan;
    const fHi = fc * halfSpan;

    const i0 = findLowerIndex(fLo);
    const i1 = findLowerIndex(fHi);

    let energy = 0;
    if (i1 > i0 + 1) {
      let weightedSum = 0;
      let weightTotal = 0;
      for (let k = i0; k <= Math.min(n - 1, i1); k++) {
        // Raised cosine kernel in log-frequency space
        const octDist = Math.abs(Math.log2(Math.max(1e-3, freqsHz[k]) / fc)) * octaveFraction * 2;
        const w = octDist <= 1.0 ? 0.5 * (1 + Math.cos(Math.PI * octDist)) : 0.05;
        weightedSum += magLinearSq[k] * w;
        weightTotal += w;
      }
      energy = weightedSum / Math.max(1e-12, weightTotal);
    } else {
      // Linear interpolation between surrounding narrowband bins
      const idx = Math.max(1, Math.min(n - 1, findLowerIndex(fc)));
      const fPrev = freqsHz[idx - 1];
      const fCurr = freqsHz[idx];
      const t = fCurr > fPrev ? Math.max(0, Math.min(1, (fc - fPrev) / (fCurr - fPrev))) : 0;
      energy = magLinearSq[idx - 1] * (1 - t) + magLinearSq[idx] * t;
    }

    const db = 10.0 * Math.log10(Math.max(1e-12, energy));
    out[i] = { freqHz: fc, db };
  }

  return out;
}
