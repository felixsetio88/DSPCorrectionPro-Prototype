import {
  applyMicCalibrationToDb,
  parseCalibrationFile,
} from '../src/dsp/calibration';
import {
  evaluatePeakingEqBandDb,
  solveHeadUnitEqCorrection,
} from '../src/dsp/eqOptimizer';
import {
  computeSingleSidedPowerSpectrum,
  decodeBase64ToFloat32,
  encodeFloat32ToBase64,
} from '../src/dsp/fft';
import { aggregateSpectrumToOctaveBands } from '../src/dsp/octaveSmoothing';
import { RtaRealtimeProcessor } from '../src/dsp/rtaProcessor';
import {
  generateExponentialSineSweep,
  generateHighFreqTimingPairStimulus,
  generatePolarityCrossoverStimulus,
  generateSubwooferTimingStimulus,
} from '../src/dsp/signals';
import {
  analyzeRecordedSweep,
  evaluateSubwooferGainSuggestion,
} from '../src/dsp/sweepAnalyzer';
import {
  computeRecommendedCrossovers,
  getDefaultEqFrequencies,
} from '../src/dsp/targetCurves';
import {
  analyzeStereoPairRecording,
  analyzeSubwooferRecording,
  compareSubwooferPolarity,
  computeRelativeSpeakerDelays,
  measureCrossoverBandLevelDb,
} from '../src/dsp/timeAlignment';
import {
  computeWeightingGainDb,
  NOMINAL_DBFS_TO_SPL_OFFSET_DB,
  SplRealtimeProcessor,
} from '../src/dsp/weighting';
import { generateTuningReportPdfBase64 } from '../src/services/pdfGenerator';
import { TuningReport } from '../src/types';

function applyDigitalPeakingBiquad(
  input: Float32Array,
  sampleRate: number,
  fcHz: number,
  gainDb: number,
  Q: number,
): Float32Array {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * fcHz) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Q);
  const cosW0 = Math.cos(w0);

  const b0 = 1 + alpha * A;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha / A;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float32Array(input.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = nb0 * x + z1;
    z1 = nb1 * x - na1 * y + z2;
    z2 = nb2 * x - na2 * y;
    out[i] = y;
  }
  return out;
}

describe('DSPCorrectionPro End-to-End Real Signal Processing Pipeline', () => {
  test('Base64 <-> Float32Array codec preserves exact IEEE-754 sample values', () => {
    const original = new Float32Array(257);
    for (let i = 0; i < original.length; i++) {
      original[i] = Math.sin(i * 0.13) * 0.912345;
    }
    const b64 = encodeFloat32ToBase64(original);
    const decoded = decodeBase64ToFloat32(b64);
    expect(decoded.length).toBe(original.length);
    for (let i = 0; i < original.length; i++) {
      expect(decoded[i]).toBeCloseTo(original[i], 6);
    }
  });

  test('Hann-windowed FFT power spectrum accurately measures sine frequency and RMS dBFS', () => {
    const sr = 48000;
    const N = 8192;
    const bin = 171; // exact bin frequency = 171 * 48000 / 8192 = 1001.953125 Hz
    const fHz = (bin * sr) / N;
    const sig = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      sig[i] = Math.sin((2 * Math.PI * fHz * i) / sr); // 1.0 peak -> -3.0103 dBFS RMS
    }

    const { powerBins } = computeSingleSidedPowerSpectrum(sig, N);
    let maxPower = 0;
    let maxBin = 0;
    for (let k = 1; k < powerBins.length; k++) {
      if (powerBins[k] > maxPower) {
        maxPower = powerBins[k];
        maxBin = k;
      }
    }

    expect(maxBin).toBe(bin);
    // Sum 3 main Hann lobe bins around peak for total tone RMS power
    const lobePower =
      (powerBins[bin - 1] + powerBins[bin] + powerBins[bin + 1]) / 1.5;
    const peakBinDbfs = 10 * Math.log10(powerBins[bin]);
    expect(peakBinDbfs).toBeCloseTo(-3.01, 1);
    expect(lobePower).toBeGreaterThan(0.4);
  });

  test('IEC 61672 A, C, and Z spectral and time-domain biquad weighting match standard', () => {
    // 1000 Hz reference must be 0.00 dB for all weightings
    expect(computeWeightingGainDb(1000, 'A')).toBeCloseTo(0, 2);
    expect(computeWeightingGainDb(1000, 'C')).toBeCloseTo(0, 2);
    expect(computeWeightingGainDb(1000, 'Z')).toBeCloseTo(0, 5);

    // IEC 61672-1 standard A-weighting at 100 Hz is -19.1 dB; C-weighting at 31.5 Hz is -3.0 dB
    expect(computeWeightingGainDb(100, 'A')).toBeCloseTo(-19.14, 1);
    expect(computeWeightingGainDb(31.5, 'C')).toBeCloseTo(-3.0, 1);

    // Verify time-domain digital IIR biquad SPL processor at 48 kHz on 100 Hz vs 1 kHz tones
    const sr = 48000;
    const len = sr; // 1.0 second
    const tone1k = new Float32Array(len);
    const tone100 = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      tone1k[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr);
      tone100[i] = 0.25 * Math.sin((2 * Math.PI * 100 * i) / sr);
    }

    const spl1k = new SplRealtimeProcessor(sr, 'A', 'fast').processBlock(
      tone1k,
      NOMINAL_DBFS_TO_SPL_OFFSET_DB,
    );
    const spl100 = new SplRealtimeProcessor(sr, 'A', 'fast').processBlock(
      tone100,
      NOMINAL_DBFS_TO_SPL_OFFSET_DB,
    );

    expect(spl100.currentDb - spl1k.currentDb).toBeCloseTo(-19.1, 0);
  });

  test('Microphone .cal / .txt parser extracts Sens Factor and interpolates log-Hz corrections', () => {
    const sampleCal = `
"UMIK-1 Calibration File"
"Sens Factor =-1.85dB, SERNO: 7104921"
* Freq(Hz)  SPL(dB)  Phase(deg)
20.0   -3.40   14.2
100.0  -0.60   2.1
1000.0  0.00   0.0
10000.0 2.20  -8.4
20000.0 -1.50 -19.0
`;
    const parsed = parseCalibrationFile(sampleCal);
    expect(parsed.fileSensitivityDb).toBeCloseTo(-1.85, 2);
    expect(parsed.points.length).toBe(5);

    // At 20 Hz, mic sensitivity is -3.40 dB -> corrected SPL adds +3.40 dB
    expect(applyMicCalibrationToDb(80.0, 20, parsed.points)).toBeCloseTo(
      83.4,
      2,
    );
    // At 1000 Hz, deviation is 0.00 dB
    expect(applyMicCalibrationToDb(80.0, 1000, parsed.points)).toBeCloseTo(
      80.0,
      2,
    );
  });

  test('Time Alignment cross-correlation recovers sub-0.05ms speaker delays and rejects silence', () => {
    const sr = 48000;
    const stim = generateHighFreqTimingPairStimulus(sr);
    const preRoll = Math.round(sr * 0.2);
    const postRoll = Math.round(sr * 0.3);

    // Simulate FL at 2.40 ms + 8.0 ms hardware latency, FR at 3.85 ms + 8.0 ms hardware latency,
    // PLUS a realistic cabin reflection 4.5 ms later at 45% amplitude + ambient cabin noise
    const hwLatMs = 8.0;
    const flTrueMs = 2.4;
    const frTrueMs = 3.85;

    const flLag = Math.round(((flTrueMs + hwLatMs) / 1000) * sr);
    const frLag = Math.round(((frTrueMs + hwLatMs) / 1000) * sr);
    const reflOffset = Math.round((4.5 / 1000) * sr);

    const rec = new Float32Array(preRoll + stim.left.length + postRoll);
    // Low-level deterministic cabin noise floor (-52 dBFS)
    let seed = 1234567;
    for (let i = 0; i < rec.length; i++) {
      seed = (seed * 16807) % 2147483647;
      rec[i] = ((seed / 2147483647) * 2 - 1) * 0.0025;
    }

    for (let i = 0; i < stim.referenceChirp.length; i++) {
      const s = stim.referenceChirp[i];
      // Direct + reflection for FL
      rec[preRoll + stim.leftStartSample + flLag + i] += s * 0.45;
      rec[preRoll + stim.leftStartSample + flLag + reflOffset + i] += s * 0.2;
      // Direct + reflection for FR
      rec[preRoll + stim.rightStartSample + frLag + i] += s * 0.38;
      rec[preRoll + stim.rightStartSample + frLag + reflOffset + i] += s * 0.17;
    }

    const res = analyzeStereoPairRecording(rec, preRoll, hwLatMs, stim);
    expect(res.ok).toBe(true);

    const delays = computeRelativeSpeakerDelays({
      FL: {
        arrivalMs: res.leftArrivalMs,
        snrDb: res.leftSnrDb,
        confidence: res.leftConfidence,
        source: 'acoustic',
      },
      FR: {
        arrivalMs: res.rightArrivalMs,
        snrDb: res.rightSnrDb,
        confidence: res.rightConfidence,
        source: 'acoustic',
      },
    });

    // Expected relative delay to add to closer FL speaker = 3.85 - 2.40 = 1.45 ms (~49.8 cm)
    expect(delays.FL?.delayToAddMs).toBeCloseTo(1.45, 1);
    expect(delays.FR?.delayToAddMs).toBeCloseTo(0.0, 2);

    // Honest failure check on silent buffer (no fabricated values!)
    const silent = new Float32Array(rec.length);
    const failRes = analyzeStereoPairRecording(silent, preRoll, hwLatMs, stim);
    expect(failRes.ok).toBe(false);
    expect(failRes.reason).toBeDefined();
  });

  test('Subwoofer FL-anchored timing and 0°/180° polarity crossover summation work accurately', () => {
    const sr = 48000;
    const subStim = generateSubwooferTimingStimulus(sr);
    const preRoll = Math.round(sr * 0.2);
    const hwOffset = Math.round(0.01 * sr); // 10 ms OS latency
    const flAcoustic = Math.round(0.0024 * sr); // 2.4 ms FL
    const subAcoustic = Math.round(0.0064 * sr); // 6.4 ms Sub (4.0 ms behind FL)

    const rec = new Float32Array(
      preRoll + subStim.left.length + Math.round(sr * 0.3),
    );
    for (let i = 0; i < rec.length; i++) {
      rec[i] = Math.sin(i * 1.7) * 0.001;
    }
    for (let i = 0; i < subStim.anchorChirp.length; i++) {
      rec[preRoll + subStim.anchorStartSample + hwOffset + flAcoustic + i] +=
        subStim.anchorChirp[i] * 0.4;
    }
    for (let i = 0; i < subStim.subBurst.length; i++) {
      rec[preRoll + subStim.subStartSample + hwOffset + subAcoustic + i] +=
        subStim.subBurst[i] * 0.5;
    }

    const subRes = analyzeSubwooferRecording(rec, preRoll, 10, subStim, 2.4);
    expect(subRes.ok).toBe(true);
    expect(subRes.anchoredToFrontLeft).toBe(true);
    expect(subRes.subArrivalMs).toBeCloseTo(6.4, 0);

    // Verify 0° vs 180° crossover summation comparison
    const { monoBurst, lowHz, highHz } = generatePolarityCrossoverStimulus(sr, 80);
    const recInPhase = new Float32Array(preRoll + monoBurst.length + 2048);
    const recCancelled = new Float32Array(preRoll + monoBurst.length + 2048);
    for (let i = 0; i < recInPhase.length; i++) {
      recInPhase[i] = Math.sin(i * 2.3) * 0.0005;
      recCancelled[i] = Math.sin(i * 2.3) * 0.0005;
    }
    for (let i = 0; i < monoBurst.length; i++) {
      // At 0°: destructive phase cancellation between doors & sub (amplitude 0.18)
      recCancelled[preRoll + i] += monoBurst[i] * 0.18;
      // At 180°: constructive summation between doors & sub (amplitude 0.62)
      recInPhase[preRoll + i] += monoBurst[i] * 0.62;
    }

    const m0 = measureCrossoverBandLevelDb(
      recCancelled,
      preRoll,
      sr,
      lowHz,
      highHz,
    );
    const m180 = measureCrossoverBandLevelDb(
      recInPhase,
      preRoll,
      sr,
      lowHz,
      highHz,
    );
    expect(m0.ok).toBe(true);
    expect(m180.ok).toBe(true);
    const pol = compareSubwooferPolarity(m0.bandDb, m180.bandDb);
    expect(pol.recommendedPhase).toBe(180);
    expect(pol.gainDifferenceDb).toBeGreaterThan(8.0);
  });

  test('Farina exponential sine sweep deconvolution + Head-Unit EQ optimizer + PDF generator work end to end', () => {
    const sr = 48000;
    const stim = generateExponentialSineSweep(sr, 1.6, 20, 20000, 0.82);
    const preRoll = Math.round(sr * 0.15);
    const postRoll = Math.round(sr * 0.25);

    // Apply realistic car-cabin acoustic anomalies to the sweep:
    // +7.5 dB cabin boom at 250 Hz (Q=2.0) and -5.0 dB cancellation at 2000 Hz (Q=1.8)
    let shaped = applyDigitalPeakingBiquad(stim.sweep, sr, 250, 7.5, 2.0);
    shaped = applyDigitalPeakingBiquad(shaped, sr, 2000, -5.0, 1.8);

    const rec = new Float32Array(preRoll + shaped.length + postRoll);
    for (let i = 0; i < rec.length; i++) {
      rec[i] = Math.sin(i * 0.91) * 0.0005;
    }
    const acousticDelaySamples = Math.round(0.006 * sr);
    for (let i = 0; i < shaped.length; i++) {
      rec[preRoll + acousticDelaySamples + i] += shaped[i] * 0.5;
    }

    const sweepRes = analyzeRecordedSweep(rec, preRoll, stim, null, 0, 0);
    expect(sweepRes.ok).toBe(true);
    expect(sweepRes.responseCurve.length).toBe(120);

    // Verify deconvolved response captured the +7.5 dB peak @ 250 Hz and -5.0 dB dip @ 2000 Hz relative to 1000 Hz
    const nearestDb = (targetF: number) =>
      sweepRes.responseCurve.reduce((best, cur) =>
        Math.abs(cur.freqHz - targetF) < Math.abs(best.freqHz - targetF)
          ? cur
          : best,
      ).db;

    const db250 = nearestDb(250);
    const db800 = nearestDb(800);
    const db2000 = nearestDb(2000);
    expect(db250 - db800).toBeGreaterThan(5.0);
    expect(db2000 - db800).toBeLessThan(-3.5);

    // Run Head-Unit 10-band EQ optimizer toward Flat target
    const eqBandsHz = getDefaultEqFrequencies('10');
    const solved = solveHeadUnitEqCorrection(
      sweepRes.responseCurve,
      eqBandsHz,
      'flat',
    );

    expect(solved.rmsErrorProjectedDb).toBeLessThan(
      solved.rmsErrorBeforeDb * 0.5,
    );

    const band250 = solved.cumulativeBands.find(b => b.freqHz === 250);
    const band2000 = solved.cumulativeBands.find(b => b.freqHz === 2000);
    expect(band250?.gainDb).toBeLessThan(-3.0); // Cuts the 250 Hz boom!
    expect(band2000?.gainDb).toBeGreaterThan(2.0); // Boosts the 2000 Hz dip!

    // Also verify RTA processor and subwoofer gain suggestion helper
    const rta = new RtaRealtimeProcessor(8192);
    const rtaFrame = rta.pushSamplesAndCompute(
      shaped.subarray(0, 8192),
      sr,
      100,
      {
        resolution: '1/3',
        weighting: 'Z',
        averaging: 'fast',
        peakHold: 'timed',
      },
    );
    expect(rtaFrame).not.toBeNull();
    expect(rtaFrame!.bands.length).toBeGreaterThan(25);

    const hotSubCurve = sweepRes.responseCurve.map(p => ({
      freqHz: p.freqHz,
      db: p.freqHz < 85 ? p.db + 14 : p.db,
    }));
    const subHint = evaluateSubwooferGainSuggestion(hotSubCurve, true, 'harman');
    expect(subHint).toContain('lower sub gain');

    expect(evaluatePeakingEqBandDb(1000, 1000, 6.0, 1.41)).toBeCloseTo(6.0, 1);

    // Verify ISO-32000 PDF 1.4 report generation from real measurements
    const report: TuningReport = {
      id: 'tune_test_1',
      kind: 'tuning_report',
      name: 'Test Civic Type-R DSP Tune',
      createdAt: new Date().toISOString(),
      micName: 'USB Measurement Mic',
      micCalFileName: 'umik1.cal',
      isSplCalibrated: true,
      hasSubwoofer: true,
      targetCurveId: 'flat',
      targetCurveLabel: 'Flat / Studio Reference',
      eqPresetId: '10',
      crossover: computeRecommendedCrossovers(true),
      timeAlignment: {
        method: 'acoustic',
        channels: computeRelativeSpeakerDelays({
          FL: { arrivalMs: 2.4, snrDb: 32, confidence: 0.9, source: 'acoustic' },
          FR: { arrivalMs: 3.85, snrDb: 31, confidence: 0.9, source: 'acoustic' },
          SUB: { arrivalMs: 6.4, snrDb: 28, confidence: 0.85, source: 'acoustic' },
        }),
        polarityCheck: {
          spl0DegDb: 78.2,
          spl180DegDb: 84.6,
          recommendedPhase: 180,
          gainDifferenceDb: 6.4,
        },
        rearEnabled: false,
        subEnabled: true,
        temperatureC: 20,
      },
      initialBeforeCurve: sweepRes.responseCurve,
      finalAfterCurve: solved.projectedAfterCurve,
      projectedFinalCurve: solved.projectedAfterCurve,
      targetCurve: solved.targetCurveAligned,
      finalEqBands: solved.cumulativeBands,
      passes: [],
      usedActualAfterMeasurement: false,
    };

    const { pdfBase64, rawPdfString } = generateTuningReportPdfBase64(report);
    expect(pdfBase64.length).toBeGreaterThan(1000);
    expect(rawPdfString.startsWith('%PDF-1.4')).toBe(true);
    expect(rawPdfString.includes('Test Civic Type-R DSP Tune')).toBe(true);
    expect(rawPdfString.trim().endsWith('%%EOF')).toBe(true);
  });

  test('Regression: 0°/180° polarity check preserves 50–75 Hz band even with 300 ms trailing post-roll silence', () => {
    const sr = 48000;
    const preRoll = Math.round(sr * 0.16);
    const postRoll = Math.round(sr * 0.3); // 14,400 samples trailing silence (total > 55k > 32,768)
    const { monoBurst, lowHz, highHz } = generatePolarityCrossoverStimulus(sr, 80);

    // Construct two recordings identical above 75 Hz, differing ONLY in the first half (50–73 Hz)
    const halfIdx = Math.floor(monoBurst.length * 0.48);
    const recCancelledLow = new Float32Array(preRoll + monoBurst.length + postRoll);
    const recSummedLow = new Float32Array(preRoll + monoBurst.length + postRoll);

    for (let i = 0; i < recSummedLow.length; i++) {
      const n = Math.sin(i * 1.91) * 0.0003;
      recCancelledLow[i] = n;
      recSummedLow[i] = n;
    }
    for (let i = 0; i < monoBurst.length; i++) {
      const lowBandGain0 = i < halfIdx ? 0.12 : 0.45;
      const lowBandGain180 = i < halfIdx ? 0.72 : 0.45;
      recCancelledLow[preRoll + i] += monoBurst[i] * lowBandGain0;
      recSummedLow[preRoll + i] += monoBurst[i] * lowBandGain180;
    }

    const m0 = measureCrossoverBandLevelDb(
      recCancelledLow,
      preRoll,
      sr,
      lowHz,
      highHz,
      120,
      monoBurst.length,
    );
    const m180 = measureCrossoverBandLevelDb(
      recSummedLow,
      preRoll,
      sr,
      lowHz,
      highHz,
      120,
      monoBurst.length,
    );

    expect(m0.ok).toBe(true);
    expect(m180.ok).toBe(true);
    // Because 50–73 Hz is preserved (not sliced off by a trailing 32,768-sample window), 180° must clearly win!
    const pol = compareSubwooferPolarity(m0.bandDb, m180.bandDb);
    expect(pol.recommendedPhase).toBe(180);
    expect(pol.gainDifferenceDb).toBeGreaterThan(2.5);
  });

  test('Regression: High-amplitude 45 Hz engine idle rumble does not reject clean 1.6–9.6 kHz door timing chirps', () => {
    const sr = 48000;
    const stim = generateHighFreqTimingPairStimulus(sr);
    const preRoll = Math.round(sr * 0.2);
    const postRoll = Math.round(sr * 0.3);
    const hwLatMs = 8.0;
    const flLag = Math.round(((2.5 + hwLatMs) / 1000) * sr);
    const frLag = Math.round(((4.1 + hwLatMs) / 1000) * sr);

    const rec = new Float32Array(preRoll + stim.left.length + postRoll);
    // Strong 45 Hz + 62 Hz engine idle rumble (amplitude 0.35, louder broadband than the 0.18 chirp!)
    for (let i = 0; i < rec.length; i++) {
      rec[i] =
        0.25 * Math.sin((2 * Math.PI * 45 * i) / sr) +
        0.12 * Math.sin((2 * Math.PI * 62 * i) / sr);
    }
    for (let i = 0; i < stim.referenceChirp.length; i++) {
      const s = stim.referenceChirp[i] * 0.18;
      rec[preRoll + stim.leftStartSample + flLag + i] += s;
      rec[preRoll + stim.rightStartSample + frLag + i] += s;
    }

    const res = analyzeStereoPairRecording(rec, preRoll, hwLatMs, stim);
    expect(res.ok).toBe(true);
    expect(res.rightArrivalMs - res.leftArrivalMs).toBeCloseTo(1.6, 1);
  });

  test('Regression: Subwoofer 50–80 Hz delay estimation does not jump 15–25 ms early onto narrowband correlation sidelobes', () => {
    const sr = 48000;
    const subStim = generateSubwooferTimingStimulus(sr);
    const preRoll = Math.round(sr * 0.2);
    const hwOffset = Math.round(0.012 * sr); // 12.0 ms OS latency
    const flAcoustic = Math.round(0.0025 * sr); // 2.5 ms FL
    const subAcoustic = Math.round(0.0075 * sr); // 7.5 ms Sub (true sub arrival)

    const rec = new Float32Array(
      preRoll + subStim.left.length + Math.round(sr * 0.3),
    );
    for (let i = 0; i < rec.length; i++) {
      rec[i] = Math.sin(i * 1.37) * 0.0008;
    }
    for (let i = 0; i < subStim.anchorChirp.length; i++) {
      rec[preRoll + subStim.anchorStartSample + hwOffset + flAcoustic + i] +=
        subStim.anchorChirp[i] * 0.45;
    }
    const trunkWallRefl = Math.round(0.0024 * sr); // 2.4 ms (~41 cm rear trunk boundary loading)
    const cabinRefl = Math.round(0.0165 * sr); // 16.5 ms (~2.8 m cabin longitudinal bounce)
    for (let i = 0; i < subStim.subBurst.length; i++) {
      const baseIdx = preRoll + subStim.subStartSample + hwOffset + subAcoustic + i;
      rec[baseIdx] += subStim.subBurst[i] * 0.55;
      if (baseIdx + trunkWallRefl < rec.length) {
        rec[baseIdx + trunkWallRefl] += subStim.subBurst[i] * 0.25;
      }
      if (baseIdx + cabinRefl < rec.length) {
        rec[baseIdx + cabinRefl] += subStim.subBurst[i] * 0.22;
      }
    }

    const subRes = analyzeSubwooferRecording(rec, preRoll, 12, subStim, 2.5);
    expect(subRes.ok).toBe(true);
    // Must stay near true acoustic arrival (7.5–10.5 ms including trunk boundary loading) and NEVER snap 15–22 ms early onto a sidelobe
    expect(subRes.subArrivalMs).toBeGreaterThan(6.8);
    expect(subRes.subArrivalMs).toBeLessThan(11.5);
  });

  test('Regression: Multi-pass EQ optimization with lockedReferenceLevelDb does not ratchet cumulative gains downward', () => {
    const eqBandsHz = getDefaultEqFrequencies('10');
    // Simulate a curve that already had Pass 1 peaks cut and is now nearly flat around 78.0 dB
    const baseCurve = Array.from({ length: 120 }, (_, idx) => {
      const f = 20 * Math.pow(1000, idx / 119);
      const bump = 4.0 * Math.exp(-Math.pow(Math.log2(f / 250) / 0.4, 2));
      return { freqHz: f, db: 78.0 + bump };
    });

    const pass1 = solveHeadUnitEqCorrection(baseCurve, eqBandsHz, 'flat');
    expect(pass1.referenceLevelDb).toBeCloseTo(78.0, 0);

    // Apply Pass 1 projected curve as Pass 2 measured input, locking Pass 1's referenceLevelDb
    const pass2 = solveHeadUnitEqCorrection(
      pass1.projectedAfterCurve,
      eqBandsHz,
      'flat',
      undefined,
      {
        previousCumulativeBands: pass1.cumulativeBands,
        lockedReferenceLevelDb: pass1.referenceLevelDb,
      },
    );

    const pass3 = solveHeadUnitEqCorrection(
      pass2.projectedAfterCurve,
      eqBandsHz,
      'flat',
      undefined,
      {
        previousCumulativeBands: pass2.cumulativeBands,
        lockedReferenceLevelDb: pass1.referenceLevelDb,
      },
    );

    expect(pass2.referenceLevelDb).toBeCloseTo(pass1.referenceLevelDb, 5);
    expect(pass3.referenceLevelDb).toBeCloseTo(pass1.referenceLevelDb, 5);

    const avgGain1 =
      pass1.cumulativeBands.reduce((s, b) => s + b.gainDb, 0) /
      pass1.cumulativeBands.length;
    const avgGain3 =
      pass3.cumulativeBands.reduce((s, b) => s + b.gainDb, 0) /
      pass3.cumulativeBands.length;

    // Average gain must NOT drift negative across passes
    expect(Math.abs(avgGain3 - avgGain1)).toBeLessThan(0.35);
  });

  test('Regression: SPL processor ignores hardware warmup zeros for minDb, reports true IEC L_peak, and exposes weightedDbfs', () => {
    const sr = 48000;
    const proc = new SplRealtimeProcessor(sr, 'A', 'fast');

    // Feed 2,048 hardware startup zeros (~42 ms < 120 ms warmup)
    const warmupZeros = new Float32Array(2048);
    const r0 = proc.processBlock(warmupZeros, 100);
    expect(r0.minDb).toBe(0);

    // Now feed 0.5 s of 100 Hz sine wave with peak amplitude 0.5 (-6.02 dBFS peak, -9.03 dBFS RMS)
    const sine100 = new Float32Array(sr / 2);
    for (let i = 0; i < sine100.length; i++) {
      sine100[i] = 0.5 * Math.sin((2 * Math.PI * 100 * i) / sr);
    }
    const r1 = proc.processBlock(sine100, 100);

    // minDb must NOT be poisoned to 0.0 dB by the leading warmup zeros!
    expect(r1.minDb).toBeGreaterThan(65);
    // For a pure steady sine wave, true instantaneous L_peak is +3.01 dB above RMS (currentDb)
    expect(r1.peakDb - r1.currentDb).toBeCloseTo(3.01, 0);
    // Under A-weighting at 100 Hz (-19.1 dB), weightedDbfs must reflect the -19.1 dB filter attenuation vs rawDbfs
    expect(r1.weightedDbfs - r1.rawDbfs).toBeCloseTo(-19.1, 0);
  });

  test('Regression: RTA processor resets infinite peak-hold immediately when switching Z -> A weighting', () => {
    const sr = 48000;
    const N = 8192;
    const rta = new RtaRealtimeProcessor(N);

    // Strong 60 Hz bass tone
    const bass = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      bass[i] = 0.6 * Math.sin((2 * Math.PI * 60 * i) / sr);
    }

    const frameZ = rta.pushSamplesAndCompute(bass, sr, 100, {
      resolution: '1/3',
      weighting: 'Z',
      averaging: 'fast',
      peakHold: 'infinite',
    })!;
    const peak63Z = frameZ.peakHold.reduce((best, b) =>
      Math.abs(b.freqHz - 63) < Math.abs(best.freqHz - 63) ? b : best,
    );

    // Switch weighting to 'A' (~-26 dB at 60 Hz): old Z-weighted peak must NOT remain stuck!
    const frameA = rta.pushSamplesAndCompute(bass, sr, 100, {
      resolution: '1/3',
      weighting: 'A',
      averaging: 'fast',
      peakHold: 'infinite',
    })!;
    const peak63A = frameA.peakHold.reduce((best, b) =>
      Math.abs(b.freqHz - 63) < Math.abs(best.freqHz - 63) ? b : best,
    );

    expect(peak63Z.db - peak63A.db).toBeGreaterThan(20);
  });

  test('Regression: RTA octave aggregation applies Hann ENBW (1.5) and proportional sub-bin scaling for flat 1/3 vs 1/24 pink/white noise', () => {
    const sr = 48000;
    const N = 8192;
    const frames = 24;

    // 1. White noise: verify total summed power across 1/3 and 1/24 bands matches true broadband RMS^2 (no +1.76 dB Hann ENBW error)
    let rng = 2463534242;
    const nextRand = () => {
      rng ^= rng << 13;
      rng ^= rng >>> 17;
      rng ^= rng << 5;
      return ((rng >>> 0) / 4294967295) * 2 - 1;
    };

    const whiteAccum = new Float64Array((N >> 1) + 1);
    let trueWhiteMsSum = 0;
    for (let f = 0; f < frames; f++) {
      const buf = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const s = nextRand() * 0.4;
        buf[i] = s;
        trueWhiteMsSum += s * s;
      }
      const { powerBins } = computeSingleSidedPowerSpectrum(buf, N);
      for (let k = 0; k < powerBins.length; k++) {
        whiteAccum[k] += powerBins[k] / frames;
      }
    }
    const trueWhiteMs = trueWhiteMsSum / (frames * N);
    const white13 = aggregateSpectrumToOctaveBands(whiteAccum, sr, N, '1/3', 20, 20000);
    const white124 = aggregateSpectrumToOctaveBands(whiteAccum, sr, N, '1/24', 20, 20000);
    const sum13 = white13.powerValues.reduce((a, b) => a + b, 0);
    const sum124 = white124.powerValues.reduce((a, b) => a + b, 0);
    // Expected energy in [20 Hz, 20 kHz] is ~20000/24000 = 83.3% of total Nyquist power; check within ±0.6 dB
    const expectedInBandMs = trueWhiteMs * (20000 / (sr / 2));
    const err13Db = 10 * Math.log10(sum13 / expectedInBandMs);
    const err124Db = 10 * Math.log10(sum124 / expectedInBandMs);
    expect(Math.abs(err13Db)).toBeLessThan(0.6);
    expect(Math.abs(err124Db)).toBeLessThan(0.6);

    // 2. Pink noise (Paul Kellet filter): verify flat response from 30 Hz to 10 kHz in both 1/3 and 1/24 octave (no +6 to +12 dB sub-bin bass boost!)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    const pinkAccum = new Float64Array((N >> 1) + 1);
    // Warm up pink filter
    for (let i = 0; i < 4096; i++) {
      const w = nextRand();
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      b6 = w * 0.115926;
    }
    for (let f = 0; f < frames * 2; f++) {
      const buf = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const w = nextRand();
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        buf[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.08;
        b6 = w * 0.115926;
      }
      const { powerBins } = computeSingleSidedPowerSpectrum(buf, N);
      for (let k = 0; k < powerBins.length; k++) {
        pinkAccum[k] += powerBins[k] / (frames * 2);
      }
    }

    const avgBandDb = (
      freqs: Float64Array,
      powers: Float64Array,
      loHz: number,
      hiHz: number,
    ) => {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < freqs.length; i++) {
        if (freqs[i] >= loHz && freqs[i] <= hiHz) {
          sum += 10 * Math.log10(Math.max(1e-13, powers[i]));
          cnt++;
        }
      }
      return sum / Math.max(1, cnt);
    };

    const pink13 = aggregateSpectrumToOctaveBands(pinkAccum, sr, N, '1/3', 20, 20000);
    const pink124 = aggregateSpectrumToOctaveBands(pinkAccum, sr, N, '1/24', 20, 20000);

    const bass13 = avgBandDb(pink13.freqsHz, pink13.powerValues, 30, 80);
    const mid13 = avgBandDb(pink13.freqsHz, pink13.powerValues, 500, 10000);
    const bass124 = avgBandDb(pink124.freqsHz, pink124.powerValues, 30, 80);
    const mid124 = avgBandDb(pink124.freqsHz, pink124.powerValues, 500, 10000);

    expect(Math.abs(bass13 - mid13)).toBeLessThan(1.8);
    expect(Math.abs(bass124 - mid124)).toBeLessThan(1.8);
    // 1/24 octave bands are 1/8 the width of 1/3 octave bands -> ~9.03 dB lower per band across the entire spectrum
    expect(mid13 - mid124).toBeCloseTo(9.03, 0);
    expect(bass13 - bass124).toBeCloseTo(9.03, 0);

    // 3. Pure 1 kHz tone keeps accurate RMS dBFS in 1/3 octave
    const tone = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      tone[i] = Math.sin((2 * Math.PI * 1000 * i) / sr); // -3.01 dBFS RMS
    }
    const { powerBins: toneBins } = computeSingleSidedPowerSpectrum(tone, N);
    const tone13 = aggregateSpectrumToOctaveBands(toneBins, sr, N, '1/3', 20, 20000);
    let peakToneDb = -Infinity;
    for (let i = 0; i < tone13.powerValues.length; i++) {
      const db = 10 * Math.log10(Math.max(1e-13, tone13.powerValues[i]));
      if (db > peakToneDb) peakToneDb = db;
    }
    expect(peakToneDb).toBeCloseTo(-3.01, 0);
  });

  test('Regression: Sweep SNR gate removes ADC DC bias before computing RMS and PDF supports inches distance unit', () => {
    const sr = 48000;
    const stim = generateExponentialSineSweep(sr, 1.2, 20, 20000, 0.82);
    const preRoll = Math.round(sr * 0.15);
    const postRoll = Math.round(sr * 0.25);

    // Inject a massive +0.18 constant ADC DC bias that would ruin un-centered SNR
    const dcBias = 0.18;
    const rec = new Float32Array(preRoll + stim.sweep.length + postRoll);
    for (let i = 0; i < rec.length; i++) {
      rec[i] = dcBias + Math.sin(i * 1.13) * 0.0005;
    }
    const delaySamples = Math.round(0.005 * sr);
    for (let i = 0; i < stim.sweep.length; i++) {
      rec[preRoll + delaySamples + i] += stim.sweep[i] * 0.08;
    }

    const sweepRes = analyzeRecordedSweep(rec, preRoll, stim, null, 0, 0);
    expect(sweepRes.ok).toBe(true);
    expect(sweepRes.snrDb).toBeGreaterThan(25);

    // Verify PDF respects 'in' distanceUnit when requested
    const report: TuningReport = {
      id: 'tune_in_test',
      kind: 'tuning_report',
      name: 'Inches Unit Test',
      createdAt: new Date().toISOString(),
      micName: 'Internal Mic',
      micCalFileName: null,
      isSplCalibrated: false,
      hasSubwoofer: false,
      targetCurveId: 'flat',
      targetCurveLabel: 'Flat / Studio Reference',
      eqPresetId: '8',
      crossover: computeRecommendedCrossovers(false),
      timeAlignment: {
        method: 'acoustic',
        channels: computeRelativeSpeakerDelays({
          FL: { arrivalMs: 2.0, snrDb: 30, confidence: 0.9, source: 'acoustic' },
          FR: { arrivalMs: 3.48, snrDb: 30, confidence: 0.9, source: 'acoustic' },
        }),
        polarityCheck: null,
        rearEnabled: false,
        subEnabled: false,
        temperatureC: 20,
      },
      initialBeforeCurve: sweepRes.responseCurve,
      finalAfterCurve: sweepRes.responseCurve,
      projectedFinalCurve: sweepRes.responseCurve,
      targetCurve: sweepRes.responseCurve,
      finalEqBands: getDefaultEqFrequencies('8').map(freqHz => ({
        freqHz,
        gainDb: 0,
      })),
      passes: [],
      usedActualAfterMeasurement: true,
    };

    const { rawPdfString: pdfIn } = generateTuningReportPdfBase64(report, 'in');
    const { rawPdfString: pdfCm } = generateTuningReportPdfBase64(report, 'cm');
    expect(pdfIn).toContain(' in\\)');
    expect(pdfIn).not.toContain(' cm\\)');
    expect(pdfCm).toContain(' cm\\)');
  });
});
