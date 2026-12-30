import {
  CustomTargetPoint,
  EqBandSetting,
  FrequencyCurvePoint,
  TargetCurveId,
} from '../types';
import {
  DEFAULT_CUSTOM_TARGET_POINTS,
  evaluateTargetCurveDb,
} from './targetCurves';

/**
 * Computes exact RBJ Audio EQ Cookbook Peaking EQ magnitude response (in dB)
 * at evaluation frequency fEvalHz for a single EQ band (fCenterHz, gainDb, Q) at sampleRate.
 */
export function evaluatePeakingEqBandDb(
  fEvalHz: number,
  fCenterHz: number,
  gainDb: number,
  Q: number,
  sampleRate = 48000,
): number {
  if (Math.abs(gainDb) < 1e-4) return 0;

  const fc = Math.max(15, Math.min(sampleRate * 0.46, fCenterHz));
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Math.max(0.25, Q));
  const cosW0 = Math.cos(w0);

  const b0 = 1 + alpha * A;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha / A;

  const invA0 = 1 / a0;
  const nb0 = b0 * invA0;
  const nb1 = b1 * invA0;
  const nb2 = b2 * invA0;
  const na1 = a1 * invA0;
  const na2 = a2 * invA0;

  const w = (2 * Math.PI * Math.min(fEvalHz, sampleRate * 0.48)) / sampleRate;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);

  const numR = nb0 + nb1 * c1 + nb2 * c2;
  const numI = -(nb1 * s1 + nb2 * s2);
  const denR = 1 + na1 * c1 + na2 * c2;
  const denI = -(na1 * s1 + na2 * s2);

  const mag = Math.hypot(numR, numI) / Math.max(1e-12, Math.hypot(denR, denI));
  return 20 * Math.log10(Math.max(1e-9, mag));
}

/**
 * Computes natural constant-Q bandwidth for each head-unit graphic EQ band based on
 * local octave spacing to adjacent bands (handles both ISO 8/10/13/15/31-band and custom center frequencies).
 */
export function computeBandQs(bandFreqsHz: number[]): number[] {
  const sorted = [...bandFreqsHz];
  const m = sorted.length;
  if (m <= 1) return [1.41];

  return sorted.map((f, idx) => {
    let octWidth = 1.0;
    if (idx === 0) {
      octWidth = Math.log2(Math.max(1.08, sorted[1] / f));
    } else if (idx === m - 1) {
      octWidth = Math.log2(Math.max(1.08, f / sorted[m - 2]));
    } else {
      const octLow = Math.log2(Math.max(1.05, f / sorted[idx - 1]));
      const octHigh = Math.log2(Math.max(1.05, sorted[idx + 1] / f));
      octWidth = 0.5 * (octLow + octHigh);
    }
    const bw = Math.max(0.22, Math.min(1.6, octWidth));
    const twoPow = Math.pow(2, bw);
    const q = Math.sqrt(twoPow) / Math.max(0.05, twoPow - 1);
    return Math.max(0.8, Math.min(4.8, q));
  });
}

export function evaluateEqCascadeAtGrid(
  gridFreqsHz: number[],
  bands: EqBandSetting[],
  qs?: number[],
  sampleRate = 48000,
): number[] {
  const bandQs = qs ?? computeBandQs(bands.map(b => b.freqHz));
  return gridFreqsHz.map(f => {
    let sumDb = 0;
    for (let k = 0; k < bands.length; k++) {
      sumDb += evaluatePeakingEqBandDb(
        f,
        bands[k].freqHz,
        bands[k].gainDb,
        bandQs[k],
        sampleRate,
      );
    }
    return sumDb;
  });
}

export interface EqOptimizationOptions {
  maxBoostDb?: number;
  maxCutDb?: number;
  stepDb?: number;
  hasSubwoofer?: boolean;
  previousCumulativeBands?: EqBandSetting[];
}

export interface EqOptimizationResult {
  targetCurveAligned: FrequencyCurvePoint[];
  projectedAfterCurve: FrequencyCurvePoint[];
  incrementalBands: EqBandSetting[];
  cumulativeBands: EqBandSetting[];
  rmsErrorBeforeDb: number;
  rmsErrorProjectedDb: number;
  referenceLevelDb: number;
}

/**
 * Computes optimal head-unit graphic EQ boost/cut values to match the measured sweep
 * response to the selected Target Curve, accounting for overlapping biquad filter skirts
 * across adjacent bands and enforcing safe amplifier headroom limits.
 */
export function solveHeadUnitEqCorrection(
  measuredCurve: FrequencyCurvePoint[],
  bandCenterFreqsHz: number[],
  targetCurveId: TargetCurveId,
  customTargetPoints: CustomTargetPoint[] = DEFAULT_CUSTOM_TARGET_POINTS,
  options: EqOptimizationOptions = {},
): EqOptimizationResult {
  const maxBoostDb = options.maxBoostDb ?? 6.0;
  const maxCutDb = options.maxCutDb ?? -12.0;
  const stepDb = options.stepDb ?? 0.5;
  const hasSubwoofer = options.hasSubwoofer ?? true;

  const cleanFreqs = [...bandCenterFreqsHz]
    .filter(f => Number.isFinite(f) && f >= 16 && f <= 20000)
    .sort((a, b) => a - b);

  // Align target curve reference level to midrange (180 Hz - 3500 Hz)
  // with slight cut-preference (+1.0 dB reference bias) to tame cabin peaks cleanly without clipping
  const midDiffs: number[] = [];
  for (const pt of measuredCurve) {
    if (pt.freqHz >= 180 && pt.freqHz <= 3500) {
      const relTarget = evaluateTargetCurveDb(targetCurveId, pt.freqHz, customTargetPoints);
      midDiffs.push(pt.db - relTarget);
    }
  }
  midDiffs.sort((a, b) => a - b);
  const medianMidLevel =
    midDiffs.length > 0
      ? midDiffs[Math.floor(midDiffs.length * 0.42)]
      : measuredCurve.reduce((s, p) => s + p.db, 0) / Math.max(1, measuredCurve.length);

  const targetCurveAligned: FrequencyCurvePoint[] = measuredCurve.map(pt => ({
    freqHz: pt.freqHz,
    db: Number(
      (
        evaluateTargetCurveDb(targetCurveId, pt.freqHz, customTargetPoints) +
        medianMidLevel
      ).toFixed(2),
    ),
  }));

  // Active optimization band range: avoid boosting sub-bass below 45 Hz if no subwoofer is installed
  const minOptimizeHz = hasSubwoofer ? 25 : 50;
  const maxOptimizeHz = 16500;

  const gridFreqs = measuredCurve.map(p => p.freqHz);
  const desiredDelta = measuredCurve.map((p, i) => targetCurveAligned[i].db - p.db);
  const weights = gridFreqs.map(f => {
    if (f < minOptimizeHz) return hasSubwoofer ? 0.4 : 0.1;
    if (f > maxOptimizeHz) return 0.35;
    if (f >= 100 && f <= 5000) return 1.25; // Vocal & staging critical region
    return 1.0;
  });

  const m = cleanFreqs.length;
  const qs = computeBandQs(cleanFreqs);

  // Precompute normalized unit-gain filter shape basis matrix B[gridIdx][bandIdx]
  // Using unit-gain (+1 dB) shape approximation refined by exact RBJ biquad evaluation!
  const basis: Float64Array[] = cleanFreqs.map((fc, k) => {
    const col = new Float64Array(gridFreqs.length);
    for (let i = 0; i < gridFreqs.length; i++) {
      col[i] = evaluatePeakingEqBandDb(gridFreqs[i], fc, 1.0, qs[k]);
    }
    return col;
  });

  const gains = new Float64Array(m);
  const prevMap = new Map<number, number>();
  if (options.previousCumulativeBands) {
    for (const b of options.previousCumulativeBands) {
      prevMap.set(b.freqHz, b.gainDb);
    }
  }

  // Projected coordinate descent over exact RBJ biquad cascade with smoothness regularization
  const lambdaL2 = 0.35;
  const lambdaSmooth = 0.45;
  const iterations = 28;

  for (let iter = 0; iter < iterations; iter++) {
    for (let k = 0; k < m; k++) {
      // Compute residual excluding band k using exact RBJ biquad evaluation
      const col = basis[k];
      let num = 0;
      let den = lambdaL2;

      for (let i = 0; i < gridFreqs.length; i++) {
        let otherEq = 0;
        for (let j = 0; j < m; j++) {
          if (j !== k && Math.abs(gains[j]) > 1e-3) {
            otherEq += col === basis[j] ? 0 : basis[j][i] * gains[j];
          }
        }
        const resid = desiredDelta[i] - otherEq;
        const w = weights[i];
        num += w * col[i] * resid;
        den += w * col[i] * col[i];
      }

      // Smoothness penalty against adjacent bands to avoid comb-like jagged EQ settings
      if (k > 0) {
        num += lambdaSmooth * gains[k - 1];
        den += lambdaSmooth;
      }
      if (k < m - 1) {
        num += lambdaSmooth * gains[k + 1];
        den += lambdaSmooth;
      }

      let rawGain = num / Math.max(1e-6, den);

      // Protect woofer excursion when no subwoofer is present
      const localMaxBoost = !hasSubwoofer && cleanFreqs[k] < 65 ? 1.5 : maxBoostDb;
      rawGain = Math.max(maxCutDb, Math.min(localMaxBoost, rawGain));

      // Also ensure cumulative gain across multi-pass tuning remains within head-unit range [-12, +9 dB]
      const prevCum = prevMap.get(cleanFreqs[k]) ?? 0;
      if (prevCum + rawGain > 9.0) rawGain = 9.0 - prevCum;
      if (prevCum + rawGain < -12.0) rawGain = -12.0 - prevCum;

      gains[k] = rawGain;
    }
  }

  // Quantize to head-unit step size (e.g. 0.5 dB)
  const incrementalBands: EqBandSetting[] = cleanFreqs.map((fc, k) => {
    const qGain = Math.round(gains[k] / stepDb) * stepDb;
    const cleanGain = Object.is(qGain, -0) ? 0 : Number(qGain.toFixed(2));
    return {
      freqHz: fc,
      gainDb: cleanGain,
      deltaDb: cleanGain,
    };
  });

  const cumulativeBands: EqBandSetting[] = incrementalBands.map(inc => {
    const prev = prevMap.get(inc.freqHz) ?? 0;
    const total = Math.max(-12, Math.min(9, Number((prev + inc.gainDb).toFixed(2))));
    return {
      freqHz: inc.freqHz,
      gainDb: Object.is(total, -0) ? 0 : total,
      deltaDb: inc.gainDb,
    };
  });

  // Compute exact Projected After response using full RBJ biquad evaluation of incrementalBands
  const eqDeltaCurve = evaluateEqCascadeAtGrid(gridFreqs, incrementalBands, qs);
  const projectedAfterCurve: FrequencyCurvePoint[] = measuredCurve.map((pt, i) => ({
    freqHz: pt.freqHz,
    db: Number((pt.db + eqDeltaCurve[i]).toFixed(2)),
  }));

  // Compute RMS error in active tuning band [minOptimizeHz, maxOptimizeHz]
  let errSqBefore = 0;
  let errSqAfter = 0;
  let errCount = 0;
  for (let i = 0; i < gridFreqs.length; i++) {
    if (gridFreqs[i] >= minOptimizeHz && gridFreqs[i] <= maxOptimizeHz) {
      const e0 = measuredCurve[i].db - targetCurveAligned[i].db;
      const e1 = projectedAfterCurve[i].db - targetCurveAligned[i].db;
      errSqBefore += e0 * e0;
      errSqAfter += e1 * e1;
      errCount++;
    }
  }

  const rmsErrorBeforeDb = Number(
    Math.sqrt(errSqBefore / Math.max(1, errCount)).toFixed(2),
  );
  const rmsErrorProjectedDb = Number(
    Math.sqrt(errSqAfter / Math.max(1, errCount)).toFixed(2),
  );

  return {
    targetCurveAligned,
    projectedAfterCurve,
    incrementalBands,
    cumulativeBands,
    rmsErrorBeforeDb,
    rmsErrorProjectedDb,
    referenceLevelDb: Number(medianMidLevel.toFixed(1)),
  };
}
