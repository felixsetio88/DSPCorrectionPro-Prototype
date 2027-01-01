import {
  ChannelTimingMeasurement,
  PolarityCheckResult,
  SpeakerChannelId,
} from '../types';
import {
  applyTukeyFadeInPlace,
  fftInPlace,
  nextPowerOfTwo,
} from './fft';
import {
  StereoPairTimingStimulus,
  SubTimingStimulus,
} from './signals';

export function speedOfSoundCmPerMs(temperatureC = 20): number {
  const metersPerSec = 331.3 + 0.606 * temperatureC;
  return metersPerSec * 0.1; // 1 m/s = 0.1 cm/ms (e.g., 343.4 m/s = 34.34 cm/ms)
}

export interface ArrivalEstimate {
  ok: boolean;
  reason?: string;
  lagSamples: number;
  snrDb: number;
  confidence: number;
}

/**
 * Computes mean-square signal energy restricted to [bandLowHz, bandHighHz] via Parseval's theorem.
 * Immune to out-of-band noise (e.g. 30-100 Hz engine idle rumble during a 1.6-9.6 kHz door chirp).
 */
export function computeInBandMeanSquare(
  slice: Float32Array,
  sampleRate: number,
  bandLowHz: number,
  bandHighHz: number,
): number {
  const len = slice.length;
  if (len < 16) return 0;

  // Copy & gently edge-taper 5% so out-of-band DC/LF step discontinuities don't leak into high-frequency bins
  const tapered = new Float32Array(slice);
  const fade = Math.max(4, Math.round(len * 0.05));
  applyTukeyFadeInPlace(tapered, fade, fade);

  const N = nextPowerOfTwo(Math.max(256, len));
  const real = new Float64Array(N);
  const imag = new Float64Array(N);

  let mean = 0;
  for (let i = 0; i < len; i++) mean += tapered[i];
  mean /= len;
  for (let i = 0; i < len; i++) real[i] = tapered[i] - mean;

  fftInPlace(real, imag, false);

  const df = sampleRate / N;
  const nyqBin = N >> 1;
  const kLo = Math.max(1, Math.floor(bandLowHz / df));
  const kHi = Math.min(nyqBin - 1, Math.ceil(bandHighHz / df));
  if (kHi < kLo) return 0;

  let twoSidedSpecEnergy = 0;
  for (let k = kLo; k <= kHi; k++) {
    twoSidedSpecEnergy += 2.0 * (real[k] * real[k] + imag[k] * imag[k]);
  }

  // Parseval: sum(x[n]^2) = (1/N) * sum(|X[k]|^2); mean-square over len active samples divides by len
  return twoSidedSpecEnergy / (N * len);
}

/**
 * Estimates exact acoustic arrival lag (in samples relative to searchSegment[0])
 * using frequency-band-restricted matched-filter + partial PHAT whitening,
 * in-band SNR verification, and Hilbert analytic envelope detection with parabolic sub-sample interpolation.
 */
export function estimateArrivalLagSamples(
  searchSegment: Float32Array,
  referenceTemplate: Float32Array,
  noiseSegmentOrRms: Float32Array | number,
  sampleRate: number,
  bandLowHz: number,
  bandHighHz: number,
  maxExpectedLagSamples: number,
  phatWeight = 0.45,
): ArrivalEstimate {
  const segLen = searchSegment.length;
  const refLen = referenceTemplate.length;
  if (segLen < refLen || refLen === 0) {
    return {
      ok: false,
      reason: 'Recorded buffer is shorter than reference test signal.',
      lagSamples: 0,
      snrDb: 0,
      confidence: 0,
    };
  }

  const N = nextPowerOfTwo(segLen + refLen);
  const segR = new Float64Array(N);
  const segI = new Float64Array(N);
  const refR = new Float64Array(N);
  const refI = new Float64Array(N);

  for (let i = 0; i < segLen; i++) segR[i] = searchSegment[i];
  for (let i = 0; i < refLen; i++) refR[i] = referenceTemplate[i];

  fftInPlace(segR, segI, false);
  fftInPlace(refR, refI, false);

  // Build single-sided analytic cross-spectrum (2x positive frequencies, 0 negative frequencies)
  // restricted to [bandLowHz, bandHighHz] so out-of-band engine/road noise is rejected
  const corrR = new Float64Array(N);
  const corrI = new Float64Array(N);
  const df = sampleRate / N;
  const kLow = Math.max(1, Math.floor(bandLowHz / df));
  const kHigh = Math.min((N >> 1) - 1, Math.ceil(bandHighHz / df));

  for (let k = kLow; k <= kHigh; k++) {
    const prodR = segR[k] * refR[k] + segI[k] * refI[k];
    const prodI = segI[k] * refR[k] - segR[k] * refI[k];
    const mag = Math.hypot(prodR, prodI);
    const weight = mag > 1e-12 ? 2.0 / Math.pow(mag, phatWeight) : 0.0;
    corrR[k] = prodR * weight;
    corrI[k] = prodI * weight;
  }

  fftInPlace(corrR, corrI, true);

  const searchLimit = Math.min(
    segLen - Math.floor(refLen * 0.5),
    maxExpectedLagSamples,
  );
  if (searchLimit <= 2) {
    return {
      ok: false,
      reason: 'Insufficient search window for delay estimation.',
      lagSamples: 0,
      snrDb: 0,
      confidence: 0,
    };
  }

  const env = new Float64Array(searchLimit);
  let globalMaxVal = 0;
  let globalMaxIdx = 0;
  let sumEnv = 0;

  for (let lag = 0; lag < searchLimit; lag++) {
    const e = Math.hypot(corrR[lag], corrI[lag]);
    env[lag] = e;
    sumEnv += e;
    if (e > globalMaxVal) {
      globalMaxVal = e;
      globalMaxIdx = lag;
    }
  }

  // Evaluate in-band signal power at the detected arrival window [globalMaxIdx, globalMaxIdx + refLen]
  const winEnd = Math.min(segLen, globalMaxIdx + refLen);
  const arrivalWindow = searchSegment.subarray(globalMaxIdx, winEnd);
  const sigBandMeanSq = computeInBandMeanSquare(
    arrivalWindow,
    sampleRate,
    bandLowHz,
    bandHighHz,
  );

  if (sigBandMeanSq < 1e-10 || globalMaxVal <= 1e-12) {
    return {
      ok: false,
      reason:
        'No test tone detected on microphone (signal silent). Check volume and head unit fader.',
      lagSamples: 0,
      snrDb: 0,
      confidence: 0,
    };
  }

  const noiseBandMeanSq =
    typeof noiseSegmentOrRms === 'number'
      ? Math.max(1e-12, noiseSegmentOrRms * noiseSegmentOrRms)
      : Math.max(
          1e-12,
          computeInBandMeanSquare(
            noiseSegmentOrRms,
            sampleRate,
            bandLowHz,
            bandHighHz,
          ),
        );

  const snrDb = 10 * Math.log10(sigBandMeanSq / noiseBandMeanSq);
  if (snrDb < 5.5) {
    return {
      ok: false,
      reason: `Test signal SNR is too low (${snrDb.toFixed(
        1,
      )} dB above in-band cabin noise). Raise head unit volume slightly and retry.`,
      lagSamples: 0,
      snrDb,
      confidence: 0,
    };
  }

  const meanEnv = sumEnv / Math.max(1, searchLimit);
  const crestRatio = globalMaxVal / Math.max(1e-12, meanEnv);
  if (crestRatio < 3.2) {
    return {
      ok: false,
      reason:
        'Ambiguous acoustic arrival peak (high cabin reflection or background noise). Move mic closer or increase level.',
      lagSamples: 0,
      snrDb,
      confidence: 0,
    };
  }

  // First-arriving direct wavefront search ONLY for wideband high-frequency chirps (bandwidth >= 1500 Hz).
  // For narrowband 50-80 Hz subwoofer bursts (~33 ms correlation envelope lobe), early sidelobes can exceed 62%
  // and cabin dimensions are sub-wavelength, so globalMaxIdx is the true group arrival peak!
  let chosenIdx = globalMaxIdx;
  const bandwidthHz = bandHighHz - bandLowHz;
  if (bandwidthHz >= 1500) {
    const lookbackSamples = Math.round(sampleRate * 0.022);
    const minSeparationSamples = Math.max(2, Math.ceil((2.0 * sampleRate) / bandwidthHz));
    const scanStart = Math.max(1, globalMaxIdx - lookbackSamples);
    const scanEnd = Math.max(scanStart, globalMaxIdx - minSeparationSamples);
    const directThreshold = globalMaxVal * 0.62;

    for (let i = scanStart; i < scanEnd; i++) {
      if (
        env[i] >= directThreshold &&
        env[i] >= env[i - 1] &&
        env[i] >= env[i + 1]
      ) {
        chosenIdx = i;
        break;
      }
    }
  }

  // Parabolic sub-sample refinement around chosenIdx
  let subSampleOffset = 0;
  if (chosenIdx > 0 && chosenIdx < searchLimit - 1) {
    const yMinus = env[chosenIdx - 1];
    const y0 = env[chosenIdx];
    const yPlus = env[chosenIdx + 1];
    const denom = yMinus - 2 * y0 + yPlus;
    if (Math.abs(denom) > 1e-12) {
      subSampleOffset = Math.max(-0.5, Math.min(0.5, (0.5 * (yMinus - yPlus)) / denom));
    }
  }

  const confidence = Math.min(1.0, Math.max(0.1, (crestRatio - 3.0) / 15.0));
  return {
    ok: true,
    lagSamples: Math.max(0, chosenIdx + subSampleOffset),
    snrDb,
    confidence,
  };
}

export interface PairTimingAnalysisResult {
  ok: boolean;
  reason?: string;
  leftArrivalMs: number;
  rightArrivalMs: number;
  leftSnrDb: number;
  rightSnrDb: number;
  leftConfidence: number;
  rightConfidence: number;
}

/**
 * Analyzes a continuous stereo pair recording (FL+FR or RL+RR) and extracts
 * hardware-compensated acoustic arrival times while preserving exact sub-sample inter-channel offset.
 */
export function analyzeStereoPairRecording(
  recorded: Float32Array,
  preRollSamples: number,
  hardwareLatencyMs: number,
  stimulus: StereoPairTimingStimulus,
): PairTimingAnalysisResult {
  const sr = stimulus.sampleRate;
  const noiseSeg = recorded.subarray(0, Math.max(0, Math.min(recorded.length, preRollSamples)));
  const maxPropagationSamples = Math.round(sr * 0.25);

  const leftOrigin = preRollSamples + stimulus.leftStartSample;
  const leftEnd = Math.min(
    recorded.length,
    preRollSamples + stimulus.rightStartSample - Math.round(sr * 0.02),
  );
  const leftSeg = recorded.subarray(leftOrigin, Math.max(leftOrigin, leftEnd));

  const leftEst = estimateArrivalLagSamples(
    leftSeg,
    stimulus.referenceChirp,
    noiseSeg,
    sr,
    1400,
    10500,
    maxPropagationSamples,
    0.45,
  );
  if (!leftEst.ok) {
    return {
      ok: false,
      reason: `Left speaker: ${leftEst.reason}`,
      leftArrivalMs: 0,
      rightArrivalMs: 0,
      leftSnrDb: leftEst.snrDb,
      rightSnrDb: 0,
      leftConfidence: 0,
      rightConfidence: 0,
    };
  }

  const rightOrigin = preRollSamples + stimulus.rightStartSample;
  const rightSeg = recorded.subarray(rightOrigin);

  const rightEst = estimateArrivalLagSamples(
    rightSeg,
    stimulus.referenceChirp,
    noiseSeg,
    sr,
    1400,
    10500,
    maxPropagationSamples,
    0.45,
  );
  if (!rightEst.ok) {
    return {
      ok: false,
      reason: `Right speaker: ${rightEst.reason}`,
      leftArrivalMs: 0,
      rightArrivalMs: 0,
      leftSnrDb: leftEst.snrDb,
      rightSnrDb: rightEst.snrDb,
      leftConfidence: leftEst.confidence,
      rightConfidence: 0,
    };
  }

  const rawLeftMs = (leftEst.lagSamples / sr) * 1000;
  const rawRightMs = (rightEst.lagSamples / sr) * 1000;

  const minRaw = Math.min(rawLeftMs, rawRightMs);
  const commonOffsetToSubtract = Math.min(hardwareLatencyMs, Math.max(0, minRaw - 0.9));

  return {
    ok: true,
    leftArrivalMs: rawLeftMs - commonOffsetToSubtract,
    rightArrivalMs: rawRightMs - commonOffsetToSubtract,
    leftSnrDb: leftEst.snrDb,
    rightSnrDb: rightEst.snrDb,
    leftConfidence: leftEst.confidence,
    rightConfidence: rightEst.confidence,
  };
}

export interface SubTimingAnalysisResult {
  ok: boolean;
  reason?: string;
  subArrivalMs: number;
  snrDb: number;
  confidence: number;
  anchoredToFrontLeft: boolean;
}

/**
 * Analyzes subwoofer 50-80 Hz timing measurement, locking onto the Front Left timing anchor pulse
 * when audible so inter-pass OS buffer jitter is eliminated completely.
 */
export function analyzeSubwooferRecording(
  recorded: Float32Array,
  preRollSamples: number,
  hardwareLatencyMs: number,
  stimulus: SubTimingStimulus,
  knownFrontLeftArrivalMs?: number,
): SubTimingAnalysisResult {
  const sr = stimulus.sampleRate;
  const noiseSeg = recorded.subarray(0, Math.max(0, Math.min(recorded.length, preRollSamples)));
  const maxPropSamples = Math.round(sr * 0.28);

  const anchorOrigin = preRollSamples + stimulus.anchorStartSample;
  const anchorEnd = Math.min(
    recorded.length,
    preRollSamples + stimulus.subStartSample - Math.round(sr * 0.01),
  );
  const anchorSeg = recorded.subarray(anchorOrigin, Math.max(anchorOrigin, anchorEnd));

  const anchorEst = estimateArrivalLagSamples(
    anchorSeg,
    stimulus.anchorChirp,
    noiseSeg,
    sr,
    1600,
    10000,
    maxPropSamples,
    0.45,
  );

  const subOrigin = preRollSamples + stimulus.subStartSample;
  const subSeg = recorded.subarray(subOrigin);

  const subEst = estimateArrivalLagSamples(
    subSeg,
    stimulus.subBurst,
    noiseSeg,
    sr,
    40,
    105,
    maxPropSamples,
    0.0,
  );

  if (!subEst.ok) {
    return {
      ok: false,
      reason: `Subwoofer: ${subEst.reason}`,
      subArrivalMs: 0,
      snrDb: subEst.snrDb,
      confidence: 0,
      anchoredToFrontLeft: false,
    };
  }

  const rawSubMs = (subEst.lagSamples / sr) * 1000;

  if (anchorEst.ok && typeof knownFrontLeftArrivalMs === 'number' && knownFrontLeftArrivalMs > 0) {
    const rawAnchorFlMs = (anchorEst.lagSamples / sr) * 1000;
    const relativeSubMinusFlMs = rawSubMs - rawAnchorFlMs;
    return {
      ok: true,
      subArrivalMs: Math.max(0.8, knownFrontLeftArrivalMs + relativeSubMinusFlMs),
      snrDb: subEst.snrDb,
      confidence: subEst.confidence,
      anchoredToFrontLeft: true,
    };
  }

  const compensatedMs = Math.max(
    1.0,
    rawSubMs - Math.min(hardwareLatencyMs, Math.max(0, rawSubMs - 1.2)),
  );
  return {
    ok: true,
    subArrivalMs: compensatedMs,
    snrDb: subEst.snrDb,
    confidence: subEst.confidence,
    anchoredToFrontLeft: false,
  };
}

/**
 * Converts measured speaker arrival times (ms) into head-unit Time Alignment delays (ms & cm),
 * delaying closer speakers to match the farthest speaker's acoustic arrival.
 */
export function computeRelativeSpeakerDelays(
  rawArrivals: Partial<
    Record<
      SpeakerChannelId,
      { arrivalMs: number; snrDb: number; confidence: number; source: 'acoustic' | 'manual' }
    >
  >,
  temperatureC = 20,
): Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>> {
  const cCmPerMs = speedOfSoundCmPerMs(temperatureC);
  const entries = Object.entries(rawArrivals) as Array<
    [
      SpeakerChannelId,
      { arrivalMs: number; snrDb: number; confidence: number; source: 'acoustic' | 'manual' },
    ]
  >;

  if (entries.length === 0) return {};

  let maxArrivalMs = 0;
  for (const [, val] of entries) {
    if (val && val.arrivalMs > maxArrivalMs) {
      maxArrivalMs = val.arrivalMs;
    }
  }

  const out: Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>> = {};
  for (const [ch, val] of entries) {
    if (!val) continue;
    const delayToAddMs = Math.max(0, maxArrivalMs - val.arrivalMs);
    out[ch] = {
      channel: ch,
      arrivalMs: Number(val.arrivalMs.toFixed(2)),
      distanceCm: Number((val.arrivalMs * cCmPerMs).toFixed(1)),
      delayToAddMs: Number(delayToAddMs.toFixed(2)),
      delayToAddCm: Number((delayToAddMs * cCmPerMs).toFixed(1)),
      snrDb: Number(val.snrDb.toFixed(1)),
      confidence: Number(val.confidence.toFixed(2)),
      source: val.source,
    };
  }
  return out;
}

/**
 * Manual tape-measure distance fallback (for Bluetooth active routes or manual verification).
 */
export function computeDelaysFromManualDistancesCm(
  distancesCm: Partial<Record<SpeakerChannelId, number>>,
  temperatureC = 20,
): Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>> {
  const cCmPerMs = speedOfSoundCmPerMs(temperatureC);
  const rawArrivals: Partial<
    Record<
      SpeakerChannelId,
      { arrivalMs: number; snrDb: number; confidence: number; source: 'manual' }
    >
  > = {};

  for (const [ch, dist] of Object.entries(distancesCm) as Array<[SpeakerChannelId, number]>) {
    if (typeof dist === 'number' && Number.isFinite(dist) && dist > 0) {
      rawArrivals[ch] = {
        arrivalMs: dist / cCmPerMs,
        snrDb: 0,
        confidence: 1,
        source: 'manual',
      };
    }
  }
  return computeRelativeSpeakerDelays(rawArrivals, temperatureC);
}

/**
 * Measures acoustic energy integrated uniformly across the full crossover burst [lowHz, highHz]
 * for 0° or 180° subwoofer polarity without truncating the 50-75 Hz start or averaging trailing post-roll silence.
 */
export function measureCrossoverBandLevelDb(
  recorded: Float32Array,
  preRollSamples: number,
  sampleRate: number,
  lowHz = 50,
  highHz = 110,
  splOffsetTotalDb = 120,
  stimulusDurationSamples?: number,
): { ok: boolean; reason?: string; bandDb: number; snrDb: number } {
  const safePreRoll = Math.max(0, Math.min(recorded.length, preRollSamples));
  const noiseSeg = recorded.subarray(0, safePreRoll);
  const rawAfterPreRoll = recorded.subarray(safePreRoll);

  if (rawAfterPreRoll.length < 2048) {
    return {
      ok: false,
      reason: 'Recorded polarity burst is too short.',
      bandDb: 0,
      snrDb: 0,
    };
  }

  // Trim active window to actual burst duration + 80 ms cabin acoustic arrival/decay margin
  // so trailing post-roll silence is excluded and 100% of 50-110 Hz from sample 0 is preserved!
  const expectedBurstSamples = stimulusDurationSamples ?? Math.round(sampleRate * 0.85);
  const propagationAndRingSamples = Math.round(sampleRate * 0.08);
  const activeLen = Math.min(
    rawAfterPreRoll.length,
    expectedBurstSamples + propagationAndRingSamples,
  );
  const activeSeg = rawAfterPreRoll.subarray(0, activeLen);

  const sigBandPower = computeInBandMeanSquare(
    activeSeg,
    sampleRate,
    lowHz,
    highHz,
  );

  const noiseBandPower =
    noiseSeg.length >= 512
      ? Math.max(1e-12, computeInBandMeanSquare(noiseSeg, sampleRate, lowHz, highHz))
      : 1e-12;

  const snrDb = 10 * Math.log10(Math.max(1e-12, sigBandPower) / noiseBandPower);
  if (snrDb < 6.0 || sigBandPower < 1e-10) {
    return {
      ok: false,
      reason: `Crossover burst SNR too low (${snrDb.toFixed(
        1,
      )} dB). Increase volume and verify sub + doors are active.`,
      bandDb: 0,
      snrDb,
    };
  }

  const netPower = Math.max(1e-12, sigBandPower - noiseBandPower);
  const bandDb = 10 * Math.log10(netPower) + splOffsetTotalDb;
  return { ok: true, bandDb, snrDb };
}

export function compareSubwooferPolarity(
  spl0DegDb: number,
  spl180DegDb: number,
): PolarityCheckResult {
  const recommendedPhase: 0 | 180 = spl180DegDb > spl0DegDb + 0.25 ? 180 : 0;
  return {
    spl0DegDb: Number(spl0DegDb.toFixed(1)),
    spl180DegDb: Number(spl180DegDb.toFixed(1)),
    recommendedPhase,
    gainDifferenceDb: Number(Math.abs(spl0DegDb - spl180DegDb).toFixed(1)),
  };
}
