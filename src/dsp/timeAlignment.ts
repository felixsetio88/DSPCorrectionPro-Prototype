import {
  ChannelTimingMeasurement,
  PolarityCheckResult,
  SpeakerChannelId,
} from '../types';
import {
  computeSingleSidedPowerSpectrum,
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

function computeRmsSlice(
  arr: Float32Array,
  start: number,
  end: number,
): number {
  const s = Math.max(0, start);
  const e = Math.min(arr.length, end);
  const count = e - s;
  if (count <= 0) return 0;
  let sumSq = 0;
  for (let i = s; i < e; i++) {
    const v = arr[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / count);
}

/**
 * Estimates exact acoustic arrival lag (in samples relative to searchSegment[0])
 * using frequency-band-restricted matched-filter + partial PHAT whitening and
 * Hilbert analytic envelope first-wavefront detection with parabolic sub-sample interpolation.
 */
export function estimateArrivalLagSamples(
  searchSegment: Float32Array,
  referenceTemplate: Float32Array,
  noiseRms: number,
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

  // Check peak window RMS vs ambient noise floor RMS
  let maxWindowRms = 0;
  const step = Math.max(32, Math.floor(refLen / 4));
  for (let pos = 0; pos + refLen <= segLen; pos += step) {
    const rms = computeRmsSlice(searchSegment, pos, pos + refLen);
    if (rms > maxWindowRms) maxWindowRms = rms;
  }

  if (maxWindowRms < 1e-5) {
    return {
      ok: false,
      reason:
        'No test tone detected on microphone (signal silent). Check volume and head unit fader.',
      lagSamples: 0,
      snrDb: 0,
      confidence: 0,
    };
  }

  const effectiveNoise = Math.max(1e-6, noiseRms);
  const snrDb = 20 * Math.log10(maxWindowRms / effectiveNoise);
  if (snrDb < 5.5) {
    return {
      ok: false,
      reason: `Test signal SNR is too low (${snrDb.toFixed(
        1,
      )} dB above cabin noise). Raise head unit volume slightly and retry.`,
      lagSamples: 0,
      snrDb,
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
  // restricted to [bandLowHz, bandHighHz] so out-of-band engine/road noise is rejected!
  const corrR = new Float64Array(N);
  const corrI = new Float64Array(N);
  const df = sampleRate / N;
  const kLow = Math.max(1, Math.floor(bandLowHz / df));
  const kHigh = Math.min((N >> 1) - 1, Math.ceil(bandHighHz / df));

  for (let k = kLow; k <= kHigh; k++) {
    // Cross-spectrum G_xy = Seg[k] * conj(Ref[k])
    const prodR = segR[k] * refR[k] + segI[k] * refI[k];
    const prodI = segI[k] * refR[k] - segR[k] * refI[k];
    const mag = Math.hypot(prodR, prodI);
    const weight = mag > 1e-12 ? 2.0 / Math.pow(mag, phatWeight) : 0.0;
    corrR[k] = prodR * weight;
    corrI[k] = prodI * weight;
  }

  fftInPlace(corrR, corrI, true);

  // Compute analytic correlation envelope |z[lag]| across valid causal lags [0, searchLimit]
  const searchLimit = Math.min(
    segLen - Math.floor(refLen * 0.5),
    maxExpectedLagSamples,
  );
  if (searchLimit <= 2) {
    return {
      ok: false,
      reason: 'Insufficient search window for delay estimation.',
      lagSamples: 0,
      snrDb,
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

  // First-arriving direct wavefront search: scan earlier local peaks within 25 ms before globalMaxIdx
  // that exceed 62% of globalMaxVal (prevents locking onto a strong windshield reflection!)
  const lookbackSamples = Math.round(sampleRate * 0.025);
  const scanStart = Math.max(1, globalMaxIdx - lookbackSamples);
  const directThreshold = globalMaxVal * 0.62;
  let chosenIdx = globalMaxIdx;

  for (let i = scanStart; i < globalMaxIdx; i++) {
    if (
      env[i] >= directThreshold &&
      env[i] >= env[i - 1] &&
      env[i] >= env[i + 1]
    ) {
      chosenIdx = i;
      break;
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
  const noiseRms = computeRmsSlice(recorded, 0, preRollSamples);
  const maxPropagationSamples = Math.round(sr * 0.25); // up to 250 ms (covers wired/USB + cabin)

  // Left channel search window begins at preRollSamples + leftStartSample
  const leftOrigin = preRollSamples + stimulus.leftStartSample;
  const leftEnd = Math.min(recorded.length, preRollSamples + stimulus.rightStartSample - Math.round(sr * 0.02));
  const leftSeg = recorded.subarray(leftOrigin, Math.max(leftOrigin, leftEnd));

  const leftEst = estimateArrivalLagSamples(
    leftSeg,
    stimulus.referenceChirp,
    noiseRms,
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

  // Right channel search window begins at preRollSamples + rightStartSample
  const rightOrigin = preRollSamples + stimulus.rightStartSample;
  const rightSeg = recorded.subarray(rightOrigin);

  const rightEst = estimateArrivalLagSamples(
    rightSeg,
    stimulus.referenceChirp,
    noiseRms,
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

  // Subtract common hardware I/O latency while keeping relative difference (rawRightMs - rawLeftMs) 100% intact,
  // and clamp floor to a physically plausible minimum cabin distance (0.8 ms ~ 27 cm)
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
  const noiseRms = computeRmsSlice(recorded, 0, preRollSamples);
  const maxPropSamples = Math.round(sr * 0.28);

  // 1. Check Front Left high-frequency timing anchor in [preRoll, preRoll + subStart]
  const anchorOrigin = preRollSamples + stimulus.anchorStartSample;
  const anchorEnd = Math.min(recorded.length, preRollSamples + stimulus.subStartSample - Math.round(sr * 0.01));
  const anchorSeg = recorded.subarray(anchorOrigin, Math.max(anchorOrigin, anchorEnd));

  const anchorEst = estimateArrivalLagSamples(
    anchorSeg,
    stimulus.anchorChirp,
    noiseRms,
    sr,
    1600,
    10000,
    maxPropSamples,
    0.45,
  );

  // 2. Detect 50-80 Hz subwoofer burst using pure matched filter (phatWeight = 0.15 preserves clean LF group envelope)
  const subOrigin = preRollSamples + stimulus.subStartSample;
  const subSeg = recorded.subarray(subOrigin);

  const subEst = estimateArrivalLagSamples(
    subSeg,
    stimulus.subBurst,
    noiseRms,
    sr,
    40,
    105,
    maxPropSamples,
    0.15,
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

  const compensatedMs = Math.max(1.0, rawSubMs - Math.min(hardwareLatencyMs, Math.max(0, rawSubMs - 1.2)));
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
 * Converts physical speaker-to-ear distances in cm into exact propagation times & head-unit delays.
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
 * Measures acoustic energy integrated across the crossover band [lowHz, highHz] for 0° or 180° subwoofer polarity.
 */
export function measureCrossoverBandLevelDb(
  recorded: Float32Array,
  preRollSamples: number,
  sampleRate: number,
  lowHz = 50,
  highHz = 110,
  splOffsetTotalDb = 120,
): { ok: boolean; reason?: string; bandDb: number; snrDb: number } {
  const noiseSeg = recorded.subarray(0, preRollSamples);
  const activeSeg = recorded.subarray(preRollSamples);
  if (activeSeg.length < 2048) {
    return {
      ok: false,
      reason: 'Recorded polarity burst is too short.',
      bandDb: 0,
      snrDb: 0,
    };
  }

  const fftSize = Math.min(32768, nextPowerOfTwo(activeSeg.length));
  const { powerBins: sigBins } = computeSingleSidedPowerSpectrum(activeSeg, fftSize);
  const df = sampleRate / fftSize;
  const kLo = Math.max(1, Math.floor(lowHz / df));
  const kHi = Math.min(sigBins.length - 1, Math.ceil(highHz / df));

  let sigBandPower = 0;
  for (let k = kLo; k <= kHi; k++) {
    sigBandPower += sigBins[k];
  }

  let noiseBandPower = 1e-12;
  if (noiseSeg.length >= 1024) {
    const nFft = nextPowerOfTwo(Math.min(8192, noiseSeg.length));
    const { powerBins: nBins } = computeSingleSidedPowerSpectrum(noiseSeg, nFft);
    const nDf = sampleRate / nFft;
    const nkLo = Math.max(1, Math.floor(lowHz / nDf));
    const nkHi = Math.min(nBins.length - 1, Math.ceil(highHz / nDf));
    let sumN = 0;
    for (let k = nkLo; k <= nkHi; k++) sumN += nBins[k];
    noiseBandPower = Math.max(1e-12, sumN);
  }

  const snrDb = 10 * Math.log10(Math.max(1e-12, sigBandPower) / noiseBandPower);
  if (snrDb < 6.0 || sigBandPower < 1e-10) {
    return {
      ok: false,
      reason: `Crossover burst SNR too low (${snrDb.toFixed(1)} dB). Increase volume and verify sub + doors are active.`,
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
