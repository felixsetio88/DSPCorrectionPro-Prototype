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
}

export interface SynchronizedMeasurementRawResult {
  recordedBase64: string;
  sampleRate: number;
  preRollSamples: number;
  hardwareLatencyMs: number;
  clippedSamples: number;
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
   * Acquires exclusive live microphone capture for ownerId (e.g. 'setup-step2', 'rta', 'spl').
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
   * Releases live microphone capture ONLY if ownerId still owns the stream.
   * Prevents late unmount/blur cleanup of a previous tab from killing a newly focused tab's capture!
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
          // Native generator stopped due to interruption; fall through to clean start
          generatorRunningNatively = false;
        }
      }

      await NativeEngine.startSignalGenerator(fullCfg);
      activeGeneratorOwner = ownerId;
      generatorRunningNatively = true;
      return true;
    });
  },

  async releaseSignalGenerator(ownerId: string): Promise<boolean> {
    return DSPAudioEngine.setOwnedSignalGenerator(ownerId, null);
  },

  markStreamsInterrupted(): void {
    activeCaptureOwner = null;
    activeGeneratorOwner = null;
    generatorRunningNatively = false;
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
