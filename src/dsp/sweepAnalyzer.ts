import {
  CalibrationPoint,
  CustomTargetPoint,
  FrequencyCurvePoint,
  TargetCurveId,
} from '../types';
import { applyMicCalibrationToDb } from './calibration';
import { buildFftFrequencies, fftInPlace, nextPowerOfTwo } from './fft';
import { smoothTransferFunctionOctave } from './octaveSmoothing';
import { SweepStimulus } from './signals';
import {
  DEFAULT_CUSTOM_TARGET_POINTS,
  evaluateTargetCurveDb,
} from './targetCurves';
import { NOMINAL_DBFS_TO_SPL_OFFSET_DB } from './weighting';

export interface SweepAnalysisResult {
  ok: boolean;
  reason?: string;
  responseCurve: FrequencyCurvePoint[];
  snrDb: number;
  clipped: boolean;
}

/**
 * Generates a 120-point logarithmically spaced frequency grid across [20 Hz, 20000 Hz].
 */
export function buildAnalysisFrequencyGrid(
  numPoints = 120,
  minHz = 20,
  maxHz = 20000,
): Float64Array {
  const grid = new Float64Array(numPoints);
  const logMin = Math.log10(minHz);
  const logSpan = Math.log10(maxHz) - logMin;
  for (let i = 0; i < numPoints; i++) {
    grid[i] = Math.pow(10, logMin + (logSpan * i) / (numPoints - 1));
  }
  return grid;
}

/**
 * Deconvolves a recorded Farina exponential sine sweep against its analytical inverse filter,
 * windows the linear impulse response (rejecting harmonic distortion products at negative times),
 * applies 1/6-octave psychoacoustic smoothing, and applies the active microphone calibration curve.
 */
export function analyzeRecordedSweep(
  recorded: Float32Array,
  preRollSamples: number,
  stimulus: SweepStimulus,
  micCalPoints?: CalibrationPoint[] | null,
  splOffsetDb = 0,
  clippedSamples = 0,
): SweepAnalysisResult {
  const sr = stimulus.sampleRate;
  const activeStart = Math.max(0, Math.min(recorded.length, preRollSamples));
  const activeRec = recorded.subarray(activeStart);

  if (activeRec.length < Math.floor(stimulus.sweep.length * 0.6)) {
    return {
      ok: false,
      reason: 'Sweep recording was truncated before completion.',
      responseCurve: [],
      snrDb: 0,
      clipped: clippedSamples > 0,
    };
  }

  // Compute DC-removed pre-roll ambient noise floor RMS vs active sweep RMS
  let noiseMean = 0;
  const noiseCount = Math.max(1, activeStart);
  if (activeStart > 64) {
    for (let i = 0; i < activeStart; i++) {
      noiseMean += recorded[i];
    }
    noiseMean /= activeStart;
  }
  let noiseSq = 0;
  for (let i = 0; i < activeStart; i++) {
    const d = recorded[i] - noiseMean;
    noiseSq += d * d;
  }
  const noiseRms = activeStart > 64 ? Math.sqrt(noiseSq / noiseCount) : 1e-6;

  const sigCheckLen = Math.min(activeRec.length, stimulus.sweep.length);
  let sigMean = 0;
  for (let i = 0; i < sigCheckLen; i++) {
    sigMean += activeRec[i];
  }
  sigMean /= Math.max(1, sigCheckLen);
  let sigSq = 0;
  for (let i = 0; i < sigCheckLen; i++) {
    const d = activeRec[i] - sigMean;
    sigSq += d * d;
  }
  const sigRms = Math.sqrt(sigSq / Math.max(1, sigCheckLen));

  if (sigRms < 1e-5) {
    return {
      ok: false,
      reason:
        'No sweep audio captured by microphone (input is silent). Verify head unit AUX/USB input and volume.',
      responseCurve: [],
      snrDb: 0,
      clipped: false,
    };
  }

  const snrDb = 20 * Math.log10(sigRms / Math.max(1e-6, noiseRms));
  if (snrDb < 7.0) {
    return {
      ok: false,
      reason: `Measured sweep SNR is too low (${snrDb.toFixed(
        1,
      )} dB above noise floor). Turn off AC/fan and raise volume slightly.`,
      responseCurve: [],
      snrDb,
      clipped: clippedSamples > 0,
    };
  }

  // Linear convolution via FFT: IR = IFFT(FFT(activeRec) * FFT(inverseFilter))
  const convLen = activeRec.length + stimulus.inverseFilter.length;
  const N = nextPowerOfTwo(convLen);
  const recR = new Float64Array(N);
  const recI = new Float64Array(N);
  const invR = new Float64Array(N);
  const invI = new Float64Array(N);

  for (let i = 0; i < activeRec.length; i++) recR[i] = activeRec[i];
  for (let i = 0; i < stimulus.inverseFilter.length; i++) {
    invR[i] = stimulus.inverseFilter[i];
  }

  fftInPlace(recR, recI, false);
  fftInPlace(invR, invI, false);

  for (let k = 0; k < N; k++) {
    const aR = recR[k];
    const aI = recI[k];
    const bR = invR[k];
    const bI = invI[k];
    recR[k] = aR * bR - aI * bI;
    recI[k] = aR * bI + aI * bR;
  }

  fftInPlace(recR, recI, true);

  // Locate linear impulse response peak near t >= sweep.length - 1
  // (Harmonic distortion impulses sit BEFORE sweep.length - 1 in Farina deconvolution!)
  const minLinearPeakIdx = Math.max(0, stimulus.inverseFilter.length - Math.round(sr * 0.05));
  const maxLinearPeakIdx = Math.min(
    N - 1,
    stimulus.inverseFilter.length + Math.round(sr * 0.45),
  );

  let peakVal = 0;
  let peakIdx = stimulus.inverseFilter.length - 1;
  for (let i = minLinearPeakIdx; i <= maxLinearPeakIdx; i++) {
    const v = Math.abs(recR[i]);
    if (v > peakVal) {
      peakVal = v;
      peakIdx = i;
    }
  }

  // Extract linear cabin impulse response window: [-25 ms pre-peak, +240 ms post-peak]
  // 265 ms window gives ~3.7 Hz frequency resolution (resolves 20-80 Hz sub modes cleanly!)
  // while rejecting 2nd/3rd harmonic distortion artifacts!
  const preIrSamples = Math.round(sr * 0.025);
  const postIrSamples = Math.round(sr * 0.24);
  const irStart = Math.max(0, peakIdx - preIrSamples);
  const irEnd = Math.min(N, peakIdx + postIrSamples);
  const irLen = irEnd - irStart;

  const irFftSize = nextPowerOfTwo(Math.max(16384, irLen));
  const irR = new Float64Array(irFftSize);
  const irI = new Float64Array(irFftSize);

  const fadeInLen = Math.min(Math.round(sr * 0.008), Math.floor(irLen / 4));
  const fadeOutLen = Math.min(Math.round(sr * 0.035), Math.floor(irLen / 3));

  for (let i = 0; i < irLen; i++) {
    let w = 1.0;
    if (i < fadeInLen) {
      w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, fadeInLen)));
    } else if (i >= irLen - fadeOutLen) {
      const rem = irLen - 1 - i;
      w = 0.5 * (1 - Math.cos((Math.PI * rem) / Math.max(1, fadeOutLen)));
    }
    irR[i] = recR[irStart + i] * w;
  }

  fftInPlace(irR, irI, false);

  const numBins = (irFftSize >> 1) + 1;
  const freqs = buildFftFrequencies(irFftSize, sr);
  const magSq = new Float64Array(numBins);

  // Convert unity transfer function (|H(f)| = 1 when recorded sweep amplitude == stimulus amplitude)
  // back to actual acoustic SPL level using stimulus RMS power ((amplitude^2)/2)
  const stimAmp = stimulus.amplitude ?? 0.82;
  const stimRmsSq = stimAmp * stimAmp * 0.5;
  for (let k = 0; k < numBins; k++) {
    const hSq = irR[k] * irR[k] + irI[k] * irI[k];
    magSq[k] = hSq * stimRmsSq;
  }

  const nyqSafe = Math.min(20000, sr * 0.45);
  const grid = buildAnalysisFrequencyGrid(120, 20, nyqSafe);
  const rawSmoothed = smoothTransferFunctionOctave(freqs, magSq, grid, 6);

  const totalSplBase = NOMINAL_DBFS_TO_SPL_OFFSET_DB + splOffsetDb;
  const calibratedCurve: FrequencyCurvePoint[] = rawSmoothed.map(pt => ({
    freqHz: Number(pt.freqHz.toFixed(1)),
    db: Number(
      applyMicCalibrationToDb(pt.db + totalSplBase, pt.freqHz, micCalPoints).toFixed(2),
    ),
  }));

  return {
    ok: true,
    responseCurve: calibratedCurve,
    snrDb: Number(snrDb.toFixed(1)),
    clipped: clippedSamples > Math.round(sr * 0.002),
  };
}

/**
 * Checks whether the subwoofer band (30-75 Hz) is significantly out of balance (> 4.5 dB)
 * relative to the midrange (250-2000 Hz) compared to the chosen Target Curve.
 */
export function evaluateSubwooferGainSuggestion(
  measuredCurve: FrequencyCurvePoint[],
  hasSubwoofer: boolean,
  targetCurveId: TargetCurveId,
  customTargetPoints: CustomTargetPoint[] = DEFAULT_CUSTOM_TARGET_POINTS,
): string | null {
  if (!hasSubwoofer || measuredCurve.length === 0) {
    return null;
  }

  const subPoints = measuredCurve.filter(p => p.freqHz >= 30 && p.freqHz <= 75);
  const midPoints = measuredCurve.filter(p => p.freqHz >= 250 && p.freqHz <= 2000);
  if (subPoints.length < 3 || midPoints.length < 5) {
    return null;
  }

  const avgMeasuredSub =
    subPoints.reduce((acc, p) => acc + p.db, 0) / subPoints.length;
  const avgMeasuredMid =
    midPoints.reduce((acc, p) => acc + p.db, 0) / midPoints.length;

  const avgTargetSub =
    subPoints.reduce(
      (acc, p) => acc + evaluateTargetCurveDb(targetCurveId, p.freqHz, customTargetPoints),
      0,
    ) / subPoints.length;
  const avgTargetMid =
    midPoints.reduce(
      (acc, p) => acc + evaluateTargetCurveDb(targetCurveId, p.freqHz, customTargetPoints),
      0,
    ) / midPoints.length;

  const measuredSubToMid = avgMeasuredSub - avgMeasuredMid;
  const targetSubToMid = avgTargetSub - avgTargetMid;
  const deltaDb = measuredSubToMid - targetSubToMid;

  if (deltaDb > 4.5) {
    return `Subwoofer bass is +${deltaDb.toFixed(
      1,
    )} dB hot vs target — lower sub gain by ~${Math.round(deltaDb)} dB first.`;
  }
  if (deltaDb < -4.5) {
    const deficit = Math.abs(deltaDb);
    return `Subwoofer bass is -${deficit.toFixed(
      1,
    )} dB low vs target — raise sub gain by ~${Math.round(deficit)} dB first.`;
  }
  return null;
}
