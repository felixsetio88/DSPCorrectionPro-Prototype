import {
  CalibrationPoint,
  FrequencyCurvePoint,
  OctaveResolution,
  RtaAveragingMode,
  RtaPeakHoldMode,
  WeightingMode,
} from '../types';
import { applyMicCalibrationToDb } from './calibration';
import { computeSingleSidedPowerSpectrum } from './fft';
import { aggregateSpectrumToOctaveBands } from './octaveSmoothing';
import {
  computeWeightingGainDb,
  NOMINAL_DBFS_TO_SPL_OFFSET_DB,
} from './weighting';

export interface RtaSpectrumFrame {
  bands: FrequencyCurvePoint[];
  peakHold: FrequencyCurvePoint[];
  peakFreqHz: number;
  peakLevelDb: number;
  midrangeRefDb: number;
}

export class RtaRealtimeProcessor {
  private readonly fftSize: number;
  private ringBuffer: Float32Array;
  private filledSamples = 0;

  private avgPower: Float64Array = new Float64Array(0);
  private avgCount = 0;
  private peakDb: Float64Array = new Float64Array(0);
  private peakHoldTimestampMs: Float64Array = new Float64Array(0);
  private lastResolution: OctaveResolution | null = null;
  private lastWeighting: WeightingMode | null = null;
  private lastCalKey = '';
  private lastSampleRate = 0;
  private lastFrameTimeMs = 0;

  constructor(fftSize = 8192) {
    this.fftSize = fftSize;
    this.ringBuffer = new Float32Array(fftSize);
  }

  resetAveraging(): void {
    this.avgPower = new Float64Array(0);
    this.avgCount = 0;
  }

  clearPeakHold(): void {
    this.peakDb.fill(-20);
    this.peakHoldTimestampMs.fill(0);
  }

  pushSamplesAndCompute(
    hopSamples: Float32Array,
    sampleRate: number,
    timestampMs: number,
    options: {
      resolution: OctaveResolution;
      weighting: WeightingMode;
      averaging: RtaAveragingMode;
      peakHold: RtaPeakHoldMode;
      micCalPoints?: CalibrationPoint[] | null;
      splOffsetDb?: number;
    },
  ): RtaSpectrumFrame | null {
    const hopLen = hopSamples.length;
    if (hopLen === 0) return null;

    if (hopLen >= this.fftSize) {
      this.ringBuffer.set(hopSamples.subarray(hopLen - this.fftSize));
      this.filledSamples = this.fftSize;
    } else {
      this.ringBuffer.copyWithin(0, hopLen);
      this.ringBuffer.set(hopSamples, this.fftSize - hopLen);
      this.filledSamples = Math.min(this.fftSize, this.filledSamples + hopLen);
    }

    if (this.filledSamples < Math.min(2048, this.fftSize)) {
      return null;
    }

    const analysisSlice =
      this.filledSamples === this.fftSize
        ? this.ringBuffer
        : this.ringBuffer.subarray(this.fftSize - this.filledSamples);

    const { powerBins } = computeSingleSidedPowerSpectrum(
      analysisSlice,
      this.fftSize,
    );

    const { freqsHz, powerValues } = aggregateSpectrumToOctaveBands(
      powerBins,
      sampleRate,
      this.fftSize,
      options.resolution,
      20,
      Math.min(20000, sampleRate * 0.47),
    );

    const numBands = freqsHz.length;
    const calKey = `${options.splOffsetDb ?? 0}:${options.micCalPoints?.length ?? 0}:${
      options.micCalPoints?.[0]?.offsetDb ?? 0
    }`;

    const dtSec =
      this.lastFrameTimeMs > 0
        ? Math.max(0.01, Math.min(0.5, (timestampMs - this.lastFrameTimeMs) / 1000))
        : hopLen / sampleRate;

    if (
      this.avgPower.length !== numBands ||
      this.lastResolution !== options.resolution ||
      this.lastSampleRate !== sampleRate
    ) {
      this.avgPower = new Float64Array(powerValues);
      this.avgCount = 1;
      this.peakDb = new Float64Array(numBands).fill(-20);
      this.peakHoldTimestampMs = new Float64Array(numBands).fill(timestampMs);
      this.lastResolution = options.resolution;
      this.lastWeighting = options.weighting;
      this.lastCalKey = calKey;
      this.lastSampleRate = sampleRate;
    } else {
      // Reset peak hold whenever weighting (Z <-> A <-> C) or mic calibration changes
      if (this.lastWeighting !== options.weighting || this.lastCalKey !== calKey) {
        this.peakDb.fill(-20);
        this.peakHoldTimestampMs.fill(timestampMs);
        this.lastWeighting = options.weighting;
        this.lastCalKey = calKey;
      }

      if (options.averaging === 'infinite') {
        this.avgCount += 1;
        const inv = 1.0 / this.avgCount;
        for (let i = 0; i < numBands; i++) {
          this.avgPower[i] += (powerValues[i] - this.avgPower[i]) * inv;
        }
      } else {
        const tau =
          options.averaging === 'fast'
            ? 0.125
            : options.averaging === 'slow'
            ? 1.0
            : 0.42;
        const alpha = 1.0 - Math.exp(-dtSec / tau);
        for (let i = 0; i < numBands; i++) {
          this.avgPower[i] += alpha * (powerValues[i] - this.avgPower[i]);
        }
        this.avgCount = 1;
      }
    }

    this.lastFrameTimeMs = timestampMs;

    const totalSplOffset =
      NOMINAL_DBFS_TO_SPL_OFFSET_DB + (options.splOffsetDb ?? 0);

    const bands: FrequencyCurvePoint[] = new Array(numBands);
    const peakHoldOut: FrequencyCurvePoint[] = new Array(numBands);

    let peakLevelDb = -Infinity;
    let peakFreqHz = 1000;
    let midSum = 0;
    let midCount = 0;

    for (let i = 0; i < numBands; i++) {
      const f = freqsHz[i];
      const rawDbfs = 10.0 * Math.log10(Math.max(1e-13, this.avgPower[i]));
      const weightDb = computeWeightingGainDb(f, options.weighting);
      const calSpl =
        applyMicCalibrationToDb(
          rawDbfs + totalSplOffset,
          f,
          options.micCalPoints,
        ) + weightDb;

      const clampedSpl = Math.max(0, Number(calSpl.toFixed(1)));
      bands[i] = { freqHz: f, db: clampedSpl };

      if (clampedSpl > peakLevelDb) {
        peakLevelDb = clampedSpl;
        peakFreqHz = f;
      }
      if (f >= 250 && f <= 2000) {
        midSum += clampedSpl;
        midCount++;
      }

      if (options.peakHold === 'off') {
        this.peakDb[i] = clampedSpl;
        this.peakHoldTimestampMs[i] = timestampMs;
      } else if (clampedSpl >= this.peakDb[i]) {
        this.peakDb[i] = clampedSpl;
        this.peakHoldTimestampMs[i] = timestampMs;
      } else if (options.peakHold === 'timed') {
        const heldMs = timestampMs - this.peakHoldTimestampMs[i];
        if (heldMs > 1400) {
          this.peakDb[i] = Math.max(clampedSpl, this.peakDb[i] - 9.0 * dtSec);
        }
      }

      peakHoldOut[i] = {
        freqHz: f,
        db: Math.max(0, Number(this.peakDb[i].toFixed(1))),
      };
    }

    return {
      bands,
      peakHold: peakHoldOut,
      peakFreqHz: Number(peakFreqHz.toFixed(1)),
      peakLevelDb: Number.isFinite(peakLevelDb) ? peakLevelDb : 0,
      midrangeRefDb: midCount > 0 ? midSum / midCount : 65,
    };
  }
}
