import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  EmitterSubscription,
} from 'react-native';
import { AudioRouteInfo } from '../types';

export interface AudioFrameEvent {
  pcmBase64: string;
  sampleRate: number;
  clippedSamples: number;
  timestampMs: number;
}

export interface SynchronizedMeasurementParams {
  stimulusLeftBase64: string;
  stimulusRightBase64: string;
  sampleRate: number;
  preRollMs: number;
  postRollMs: number;
  preserveSessionLatency?: boolean;
}

export interface SynchronizedMeasurementRawResult {
  recordedBase64: string;
  sampleRate: number;
  preRollSamples: number;
  hardwareLatencyMs: number;
  clippedSamples: number;
}

export interface TimingSessionInfo {
  sampleRate: number;
  hardwareLatencyMs: number;
}

export interface PickedCalibrationFile {
  cancelled: boolean;
  fileName?: string;
  content?: string;
}

export interface PdfExportResult {
  savedPath: string;
  shared: boolean;
}

export interface SignalGeneratorConfig {
  type: 'pink' | 'white' | 'sine';
  frequencyHz: number;
  volume: number;
  channel?: 'stereo' | 'left' | 'right';
}

interface NativeDSPAudioEngineSpec {
  requestMicrophonePermission(): Promise<boolean>;
  getAudioRouteInfo(): Promise<AudioRouteInfo>;
  selectInputDevice(deviceId: string | null): Promise<AudioRouteInfo>;
  startLiveCapture(hopSize: number): Promise<{ sampleRate: number; isUnprocessed: boolean }>;
  stopLiveCapture(): Promise<boolean>;
  startSignalGenerator(config: {
    type: 'pink' | 'white' | 'sine';
    frequencyHz: number;
    volume: number;
    channel: 'stereo' | 'left' | 'right';
  }): Promise<boolean>;
  updateSignalGenerator(config: {
    type: 'pink' | 'white' | 'sine';
    frequencyHz: number;
    volume: number;
    channel: 'stereo' | 'left' | 'right';
  }): Promise<boolean>;
  stopSignalGenerator(): Promise<boolean>;
  runSynchronizedMeasurement(
    params: SynchronizedMeasurementParams,
  ): Promise<SynchronizedMeasurementRawResult>;
  startTimingSession?(): Promise<TimingSessionInfo>;
  runTimingMeasurementInSession?(
    params: SynchronizedMeasurementParams,
  ): Promise<SynchronizedMeasurementRawResult>;
  stopTimingSession?(): Promise<boolean>;
  pickCalibrationFile(): Promise<PickedCalibrationFile>;
  exportPdfFile(params: {
    fileName: string;
    pdfBase64: string;
    mode: 'save' | 'share';
  }): Promise<PdfExportResult>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const NativeEngine: NativeDSPAudioEngineSpec | undefined =
  NativeModules.DSPAudioEngine;

const emitter = NativeEngine ? new NativeEventEmitter(NativeModules.DSPAudioEngine) : null;

function requireNativeEngine(): NativeDSPAudioEngineSpec {
  if (!NativeEngine) {
    throw new Error(
      `DSPAudioEngine native module is unavailable on ${Platform.OS}. Build and run the native iOS/Android target (npx react-native run-ios / run-android).`,
    );
  }
  return NativeEngine;
}

// Serialized async command queue + owner tokens so tab transitions (Setup <-> RTA <-> SPL)
// can NEVER race and stop another tab's newly started capture or signal generator!
let activeCaptureOwner: string | null = null;
let activeGeneratorOwner: string | null = null;
let generatorRunningNatively = false;
let engineOpChain: Promise<any> = Promise.resolve();

// Continuous Time-Alignment Session state across Front (Step 3), Rear (Step 4), and Sub (Step 5)
let timingSessionState: {
  active: boolean;
  sampleRate: number;
  lockedHardwareLatencyMs: number | null;
} = {
  active: false,
  sampleRate: 48000,
  lockedHardwareLatencyMs: null,
};

function enqueueEngineOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = engineOpChain.then(fn, fn);
  engineOpChain = next.catch(() => undefined);
  return next;
}

export const DSPAudioEngine = {
  isAvailable(): boolean {
    return Boolean(NativeEngine);
  },

  async requestMicrophonePermission(): Promise<boolean> {
    return requireNativeEngine().requestMicrophonePermission();
  },

  async getAudioRouteInfo(): Promise<AudioRouteInfo> {
    return requireNativeEngine().getAudioRouteInfo();
  },

  async selectInputDevice(deviceId: string | null): Promise<AudioRouteInfo> {
    return requireNativeEngine().selectInputDevice(deviceId);
  },

  /**
   * Acquires exclusive live microphone capture for ownerId (e.g. 'setup-level', 'rta', 'spl').
   */
  async acquireLiveCapture(
    ownerId: string,
    hopSize = 2048,
  ): Promise<{ sampleRate: number; isUnprocessed: boolean }> {
    return enqueueEngineOp(async () => {
      const res = await requireNativeEngine().startLiveCapture(hopSize);
      activeCaptureOwner = ownerId;
      return res;
    });
  },

  /**
   * Owner-scoped alias for starting live microphone capture.
   */
  async startLiveCapture(
    hopSize = 2048,
    ownerId = 'default',
  ): Promise<{ sampleRate: number; isUnprocessed: boolean }> {
    return DSPAudioEngine.acquireLiveCapture(ownerId, hopSize);
  },

  /**
   * Releases live microphone capture ONLY if ownerId still owns the stream.
   */
  async releaseLiveCapture(ownerId: string): Promise<boolean> {
    return enqueueEngineOp(async () => {
      if (!NativeEngine) return false;
      if (activeCaptureOwner !== ownerId) {
        return false;
      }
      activeCaptureOwner = null;
      return NativeEngine.stopLiveCapture();
    });
  },

  /**
   * Owner-scoped alias for stopping live microphone capture.
   */
  async stopLiveCapture(ownerId = 'default'): Promise<boolean> {
    return DSPAudioEngine.releaseLiveCapture(ownerId);
  },

  /**
   * Starts or updates the continuous test signal generator for ownerId, automatically recovering
   * if the native generator was stopped by an interruption or previous failure.
   */
  async setOwnedSignalGenerator(
    ownerId: string,
    config: SignalGeneratorConfig | null,
  ): Promise<boolean> {
    return enqueueEngineOp(async () => {
      if (!NativeEngine) {
        if (!config) return false;
        throw new Error(`DSPAudioEngine native module is unavailable on ${Platform.OS}.`);
      }

      if (!config) {
        if (activeGeneratorOwner !== ownerId && activeGeneratorOwner !== null) {
          return false;
        }
        activeGeneratorOwner = null;
        generatorRunningNatively = false;
        return NativeEngine.stopSignalGenerator();
      }

      const fullCfg = {
        ...config,
        channel: config.channel ?? 'stereo',
      };

      if (generatorRunningNatively && activeGeneratorOwner === ownerId) {
        try {
          await NativeEngine.updateSignalGenerator(fullCfg);
          return true;
        } catch {
          generatorRunningNatively = false;
        }
      }

      await NativeEngine.startSignalGenerator(fullCfg);
      activeGeneratorOwner = ownerId;
      generatorRunningNatively = true;
      return true;
    });
  },

  async startSignalGenerator(
    config: SignalGeneratorConfig,
    ownerId = 'default',
  ): Promise<boolean> {
    return DSPAudioEngine.setOwnedSignalGenerator(ownerId, config);
  },

  async releaseSignalGenerator(ownerId: string): Promise<boolean> {
    return DSPAudioEngine.setOwnedSignalGenerator(ownerId, null);
  },

  async stopSignalGenerator(ownerId = 'default'): Promise<boolean> {
    return DSPAudioEngine.setOwnedSignalGenerator(ownerId, null);
  },

  markStreamsInterrupted(): void {
    activeCaptureOwner = null;
    activeGeneratorOwner = null;
    generatorRunningNatively = false;
    timingSessionState = {
      active: false,
      sampleRate: 48000,
      lockedHardwareLatencyMs: null,
    };
  },

  /**
   * Starts or maintains a continuous acoustic Time-Alignment session across Steps 3, 4, and 5
   * (Front, Rear, and Sub) so sample rate and session latency baseline stay locked across pairs.
   */
  async startTimingSession(): Promise<TimingSessionInfo> {
    return enqueueEngineOp(async () => {
      const eng = requireNativeEngine();
      if (timingSessionState.active) {
        return {
          sampleRate: timingSessionState.sampleRate,
          hardwareLatencyMs: timingSessionState.lockedHardwareLatencyMs ?? 0,
        };
      }

      activeCaptureOwner = null;
      activeGeneratorOwner = null;
      generatorRunningNatively = false;

      if (typeof eng.startTimingSession === 'function') {
        const nativeInfo = await eng.startTimingSession();
        timingSessionState = {
          active: true,
          sampleRate: nativeInfo.sampleRate || 48000,
          lockedHardwareLatencyMs: nativeInfo.hardwareLatencyMs,
        };
        return nativeInfo;
      }

      const route = await eng.getAudioRouteInfo();
      const sr = route?.sampleRate && route.sampleRate > 0 ? route.sampleRate : 48000;
      const estLat =
        (route?.hardwareInputLatencyMs ?? 0) + (route?.hardwareOutputLatencyMs ?? 0);
      timingSessionState = {
        active: true,
        sampleRate: sr,
        lockedHardwareLatencyMs: estLat > 0 ? estLat : null,
      };
      return {
        sampleRate: sr,
        hardwareLatencyMs: estLat,
      };
    });
  },

  isTimingSessionActive(): boolean {
    return timingSessionState.active;
  },

  /**
   * Runs a synchronized timing chirp/burst within the active Timing Session,
   * preserving consistent session latency across Front, Rear, and Subwoofer steps.
   */
  async runTimingMeasurementInSession(
    params: SynchronizedMeasurementParams,
    options: { preserveSessionLatency?: boolean } = { preserveSessionLatency: true },
  ): Promise<SynchronizedMeasurementRawResult> {
    const preserve =
      options.preserveSessionLatency ?? params.preserveSessionLatency ?? true;

    return enqueueEngineOp(async () => {
      const eng = requireNativeEngine();
      activeCaptureOwner = null;
      activeGeneratorOwner = null;
      generatorRunningNatively = false;

      const fullParams: SynchronizedMeasurementParams = {
        ...params,
        preserveSessionLatency: preserve,
      };

      let rawRes: SynchronizedMeasurementRawResult;
      if (
        timingSessionState.active &&
        typeof eng.runTimingMeasurementInSession === 'function'
      ) {
        rawRes = await eng.runTimingMeasurementInSession(fullParams);
      } else {
        rawRes = await eng.runSynchronizedMeasurement(fullParams);
      }

      if (!timingSessionState.active) {
        timingSessionState = {
          active: true,
          sampleRate: rawRes.sampleRate,
          lockedHardwareLatencyMs: rawRes.hardwareLatencyMs,
        };
      } else if (timingSessionState.lockedHardwareLatencyMs === null) {
        timingSessionState.lockedHardwareLatencyMs = rawRes.hardwareLatencyMs;
        timingSessionState.sampleRate = rawRes.sampleRate;
      }

      if (preserve && timingSessionState.lockedHardwareLatencyMs !== null) {
        return {
          ...rawRes,
          hardwareLatencyMs: timingSessionState.lockedHardwareLatencyMs,
        };
      }
      return rawRes;
    });
  },

  /**
   * Tears down the continuous acoustic Time-Alignment session when leaving Timing steps,
   * switching to Manual Distance mode, or blurring the Setup screen.
   */
  async stopTimingSession(): Promise<boolean> {
    return enqueueEngineOp(async () => {
      const wasActive = timingSessionState.active;
      timingSessionState = {
        active: false,
        sampleRate: 48000,
        lockedHardwareLatencyMs: null,
      };
      if (!NativeEngine) return false;
      if (wasActive && typeof NativeEngine.stopTimingSession === 'function') {
        return NativeEngine.stopTimingSession();
      }
      return wasActive;
    });
  },

  async runSynchronizedMeasurement(
    params: SynchronizedMeasurementParams,
  ): Promise<SynchronizedMeasurementRawResult> {
    return enqueueEngineOp(async () => {
      activeCaptureOwner = null;
      activeGeneratorOwner = null;
      generatorRunningNatively = false;
      return requireNativeEngine().runSynchronizedMeasurement(params);
    });
  },

  async pickCalibrationFile(): Promise<PickedCalibrationFile> {
    return requireNativeEngine().pickCalibrationFile();
  },

  async exportPdfFile(params: {
    fileName: string;
    pdfBase64: string;
    mode: 'save' | 'share';
  }): Promise<PdfExportResult> {
    return requireNativeEngine().exportPdfFile(params);
  },

  onAudioFrame(listener: (frame: AudioFrameEvent) => void): EmitterSubscription | null {
    if (!emitter) return null;
    return emitter.addListener('onAudioFrame', listener);
  },

  onAudioRouteChanged(
    listener: (info: AudioRouteInfo) => void,
  ): EmitterSubscription | null {
    if (!emitter) return null;
    return emitter.addListener('onAudioRouteChanged', listener);
  },

  onAudioError(
    listener: (err: { message: string }) => void,
  ): EmitterSubscription | null {
    if (!emitter) return null;
    return emitter.addListener('onAudioError', err => {
      DSPAudioEngine.markStreamsInterrupted();
      listener(err);
    });
  },
};
