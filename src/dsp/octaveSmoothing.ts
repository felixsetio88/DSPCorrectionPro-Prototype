import { FrequencyCurvePoint, OctaveResolution } from '../types';

const resolutionDenominator: Record<Exclude<OctaveResolution, 'raw'>, number> = {
  '1/3': 3,
  '1/6': 6,
  '1/12': 12,
  '1/24': 24,
};

/**
 * Equivalent Noise Bandwidth (ENBW) in bins of the Hann window used in
 * computeSingleSidedPowerSpectrum(). Because powerBins[k] is normalized by coherent
 * gain (CG = 0.5, CG^2 = 0.25) rather than incoherent window power (3/8 = 0.375),
 * each bin carries 0.375 / 0.25 = 1.5 bins of broadband noise bandwidth.
 */
const HANN_ENBW_BINS = 1.5;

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
 * Linear interpolation of narrowband power spectrum at continuous bin index u = fHz / binWidthHz.
 */
function interpolatePowerAtBin(
  powerBins: Float64Array,
  u: number,
): number {
  const maxBin = powerBins.length - 1;
  if (maxBin <= 0) return 0;
  const clamped = Math.max(1, Math.min(maxBin, u));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(maxBin, i0 + 1);
  const frac = clamped - i0;
  return powerBins[i0] * (1 - frac) + powerBins[i1] * frac;
}

/**
 * Exact piecewise-linear integral of powerBins(u) over continuous bin range [uLow, uHigh].
 * Seamless across sub-bin (< 1 FFT bin at low frequencies in 1/12 & 1/24 oct) and multi-bin
 * high-frequency bands with zero branch discontinuity.
 */
function integrateSpectrumOverBins(
  powerBins: Float64Array,
  uLow: number,
  uHigh: number,
): number {
  const maxBin = powerBins.length - 1;
  if (maxBin < 1 || uHigh <= uLow) return 0;

  const a = Math.max(1, Math.min(maxBin, uLow));
  const b = Math.max(a, Math.min(maxBin, uHigh));
  if (b <= a) {
    return interpolatePowerAtBin(powerBins, a) * Math.max(0, uHigh - uLow);
  }

  if (Math.floor(a) === Math.floor(b)) {
    return (
      0.5 *
      (interpolatePowerAtBin(powerBins, a) +
        interpolatePowerAtBin(powerBins, b)) *
      (b - a)
    );
  }

  const kFirst = Math.ceil(a);
  const kLast = Math.floor(b);
  let integral = 0;

  if (kFirst > a) {
    integral +=
      0.5 *
      (interpolatePowerAtBin(powerBins, a) + powerBins[kFirst]) *
      (kFirst - a);
  }

  for (let k = kFirst; k < kLast; k++) {
    integral += 0.5 * (powerBins[k] + powerBins[k + 1]);
  }

  if (b > kLast) {
    integral +=
      0.5 *
      (powerBins[kLast] + interpolatePowerAtBin(powerBins, b)) *
      (b - kLast);
  }

  return integral;
}

/**
 * Aggregates a single-sided FFT power spectrum into fractional-octave bands (1/3, 1/6, 1/12, 1/24)
 * or log-thinned Raw narrowband bins across 20 Hz - 20 kHz.
 *
 * Divides integrated coherent-gain bin power by the Hann window ENBW (1.5) and scales
 * proportionally by true fractional-octave bandwidth (including sub-bin low-frequency bands),
 * so pink noise renders flat across 1/3, 1/6, 1/12, and 1/24 octave resolutions while pure tones
 * preserve accurate RMS level.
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
  const maxBin = powerBins.length - 1;

  for (let i = 0; i < centers.length; i++) {
    const fc = centers[i];
    const idealLowHz = fc / halfBandFactor;
    const idealHighHz = fc * halfBandFactor;
    const clampedLowHz = Math.max(binWidthHz, idealLowHz);
    const clampedHighHz = Math.min(nyquist, Math.min(maxBin * binWidthHz, idealHighHz));

    const uLow = clampedLowHz / binWidthHz;
    const uHigh = clampedHighHz / binWidthHz;
    const idealSpanBins = (idealHighHz - idealLowHz) / binWidthHz;
    const clampedSpanBins = uHigh - uLow;

    if (clampedSpanBins > 1e-6) {
      const rawIntegral = integrateSpectrumOverBins(powerBins, uLow, uHigh);
      // Compensate only if band clipped against Nyquist or bin 1 boundary
      const boundaryCompensation = idealSpanBins / clampedSpanBins;
      outPower[i] = (rawIntegral * boundaryCompensation) / HANN_ENBW_BINS;
    } else {
      const pCenter = interpolatePowerAtBin(powerBins, fc / binWidthHz);
      outPower[i] = (pCenter * idealSpanBins) / HANN_ENBW_BINS;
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
