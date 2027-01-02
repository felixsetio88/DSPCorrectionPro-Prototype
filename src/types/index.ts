export type ThemeMode = 'dark' | 'light';

export type MainTabId = 'Setup' | 'RTA' | 'SPL' | 'History' | 'Settings';

export type AudioInputCategory = 'internal' | 'usb' | 'wired' | 'bluetooth' | 'external';
export type AudioOutputCategory = 'speaker' | 'wired' | 'usb' | 'bluetooth' | 'other';

export interface AudioInputDevice {
  id: string;
  name: string;
  category: AudioInputCategory;
  isDefault: boolean;
}

export interface AudioRouteInfo {
  inputs: AudioInputDevice[];
  selectedInputId: string | null;
  selectedInputName: string;
  outputName: string;
  outputCategory: AudioOutputCategory;
  isBluetoothOutput: boolean;
  isBluetoothInput: boolean;
  sampleRate: number;
  isUnprocessedSupported: boolean;
  hardwareInputLatencyMs: number;
  hardwareOutputLatencyMs: number;
}

export interface CalibrationPoint {
  freqHz: number;
  offsetDb: number;
}

export interface MicCalibrationProfile {
  micId: string;
  micName: string;
  splOffsetDb: number;
  fileSensitivityDb: number | null;
  calFileName: string | null;
  points: CalibrationPoint[];
  updatedAt: string;
}

export type TargetCurveId =
  | 'harman'
  | 'audiofrog'
  | 'bk'
  | 'flat'
  | 'sql'
  | 'dynamic'
  | 'custom';

export interface CustomTargetPoint {
  freqHz: number;
  db: number;
}

export type EqPresetId = '8' | '10' | '13' | '15' | '31' | 'custom';

export interface EqBandSetting {
  freqHz: number;
  gainDb: number;
  deltaDb?: number;
}

export type SpeakerChannelId = 'FL' | 'FR' | 'RL' | 'RR' | 'SUB';

export interface ChannelTimingMeasurement {
  channel: SpeakerChannelId;
  arrivalMs: number;
  distanceCm: number;
  delayToAddMs: number;
  delayToAddCm: number;
  snrDb: number;
  confidence: number;
  source: 'acoustic' | 'manual';
}

export interface PolarityCheckResult {
  spl0DegDb: number;
  spl180DegDb: number;
  recommendedPhase: 0 | 180;
  gainDifferenceDb: number;
}

export interface TimeAlignmentSummary {
  method: 'acoustic' | 'manual';
  channels: Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>>;
  polarityCheck: PolarityCheckResult | null;
  rearEnabled: boolean;
  subEnabled: boolean;
  temperatureC: number;
}

export interface CrossoverRecommendation {
  hasSubwoofer: boolean;
  frontRearHpfHz: number;
  frontRearSlopeDbOct: 12 | 24;
  subLpfHz: number | null;
  subSlopeDbOct: 12 | 24 | null;
}

export interface FrequencyCurvePoint {
  freqHz: number;
  db: number;
}

export interface EqPassRecord {
  passNumber: number;
  measuredCurve: FrequencyCurvePoint[];
  projectedAfterCurve: FrequencyCurvePoint[];
  targetCurveAligned: FrequencyCurvePoint[];
  cumulativeBands: EqBandSetting[];
  incrementalBands: EqBandSetting[];
  rmsErrorBeforeDb: number;
  rmsErrorProjectedDb: number;
  referenceLevelDb?: number;
  clipped?: boolean;
  subLevelSuggestion: string | null;
  snrDb: number;
  measuredAt: string;
}

export interface TuningReport {
  id: string;
  kind: 'tuning_report';
  name: string;
  createdAt: string;
  micName: string;
  micCalFileName: string | null;
  isSplCalibrated: boolean;
  hasSubwoofer: boolean;
  targetCurveId: TargetCurveId;
  targetCurveLabel: string;
  eqPresetId: EqPresetId;
  crossover: CrossoverRecommendation;
  timeAlignment: TimeAlignmentSummary;
  initialBeforeCurve: FrequencyCurvePoint[];
  finalAfterCurve: FrequencyCurvePoint[];
  projectedFinalCurve: FrequencyCurvePoint[];
  targetCurve: FrequencyCurvePoint[];
  finalEqBands: EqBandSetting[];
  passes: EqPassRecord[];
  usedActualAfterMeasurement: boolean;
}

export type WeightingMode = 'A' | 'C' | 'Z';
export type SplResponseMode = 'fast' | 'slow' | 'impulse';

export interface SplSavedReading {
  id: string;
  kind: 'spl_reading';
  name: string;
  createdAt: string;
  micName: string;
  isCalibrated: boolean;
  calibrationOffsetDb: number;
  weighting: WeightingMode;
  response: SplResponseMode;
  currentDb: number;
  minDb: number;
  maxDb: number;
  leqDb: number;
  peakDb: number;
}

export type HistoryItem = TuningReport | SplSavedReading;

export type OctaveResolution = '1/3' | '1/6' | '1/12' | '1/24' | 'raw';
export type RtaAveragingMode = 'fast' | 'slow' | 'exponential' | 'infinite';
export type RtaPeakHoldMode = 'off' | 'timed' | 'infinite';
export type RtaDisplayStyle = 'bars' | 'line' | 'area';
export type GeneratorSignalType = 'off' | 'pink' | 'white' | 'sine';

export interface RtaSettings {
  octaveResolution: OctaveResolution;
  weighting: WeightingMode;
  averaging: RtaAveragingMode;
  peakHold: RtaPeakHoldMode;
  targetOverlay: TargetCurveId | 'off';
  displayStyle: RtaDisplayStyle;
  generatorType: GeneratorSignalType;
  generatorSineHz: number;
  generatorVolume: number; // 0.0 to 1.0
}

export interface SplSettings {
  weighting: WeightingMode;
  response: SplResponseMode;
  peakHoldEnabled: boolean;
}

export type DriverSide = 'LHD' | 'RHD';
export type DistanceUnit = 'cm' | 'in';
export type TemperatureUnit = 'C' | 'F';

export interface GlobalPreferences {
  driverSide: DriverSide;
  distanceUnit: DistanceUnit;
  temperatureUnit: TemperatureUnit;
  ambientTempC: number;
}

