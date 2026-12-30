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

  async startLiveCapture(
    hopSize = 2048,
  ): Promise<{ sampleRate: number; isUnprocessed: boolean }> {
    return requireNativeEngine().startLiveCapture(hopSize);
  },

  async stopLiveCapture(): Promise<boolean> {
    if (!NativeEngine) return false;
    return NativeEngine.stopLiveCapture();
  },

  async startSignalGenerator(config: {
    type: 'pink' | 'white' | 'sine';
    frequencyHz: number;
    volume: number;
    channel?: 'stereo' | 'left' | 'right';
  }): Promise<boolean> {
    return requireNativeEngine().startSignalGenerator({
      ...config,
      channel: config.channel ?? 'stereo',
    });
  },

  async updateSignalGenerator(config: {
    type: 'pink' | 'white' | 'sine';
    frequencyHz: number;
    volume: number;
    channel?: 'stereo' | 'left' | 'right';
  }): Promise<boolean> {
    return requireNativeEngine().updateSignalGenerator({
      ...config,
      channel: config.channel ?? 'stereo',
    });
  },

  async stopSignalGenerator(): Promise<boolean> {
    if (!NativeEngine) return false;
    return NativeEngine.stopSignalGenerator();
  },

  async runSynchronizedMeasurement(
    params: SynchronizedMeasurementParams,
  ): Promise<SynchronizedMeasurementRawResult> {
    return requireNativeEngine().runSynchronizedMeasurement(params);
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
    return emitter.addListener('onAudioError', listener);
  },
};
