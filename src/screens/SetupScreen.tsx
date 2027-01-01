import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { BluetoothNoticeBanner } from '../components/BluetoothNoticeBanner';
import { CarCabinDiagram } from '../components/CarCabinDiagram';
import { CrossoverDiagram } from '../components/CrossoverDiagram';
import { FaderGraphic } from '../components/FaderGraphic';
import { FrequencyResponseChart } from '../components/FrequencyResponseChart';
import { PinkNoiseLevelMeter } from '../components/LevelMeter';
import { MicPlacementVisual } from '../components/MicPlacementVisual';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import { useApp } from '../context/AppContext';
import { interpolateMicSensitivityDb } from '../dsp/calibration';
import { solveHeadUnitEqCorrection } from '../dsp/eqOptimizer';
import {
  decodeBase64ToFloat32,
  encodeFloat32ToBase64,
} from '../dsp/fft';
import {
  generateExponentialSineSweep,
  generateHighFreqTimingPairStimulus,
  generatePolarityCrossoverStimulus,
  generateSubwooferTimingStimulus,
} from '../dsp/signals';
import {
  analyzeRecordedSweep,
  evaluateSubwooferGainSuggestion,
} from '../dsp/sweepAnalyzer';
import {
  computeRecommendedCrossovers,
  getDefaultEqFrequencies,
  TARGET_CURVE_OPTIONS,
} from '../dsp/targetCurves';
import {
  analyzeStereoPairRecording,
  analyzeSubwooferRecording,
  compareSubwooferPolarity,
  computeDelaysFromManualDistancesCm,
  computeRelativeSpeakerDelays,
  measureCrossoverBandLevelDb,
} from '../dsp/timeAlignment';
import {
  NOMINAL_DBFS_TO_SPL_OFFSET_DB,
  SplRealtimeProcessor,
} from '../dsp/weighting';
import { DSPAudioEngine } from '../native/DSPAudioEngine';
import { generateTuningReportPdfBase64 } from '../services/pdfGenerator';
import { FONTS } from '../theme';
import {
  EqPassRecord,
  EqPresetId,
  PolarityCheckResult,
  SpeakerChannelId,
  TargetCurveId,
  TuningReport,
} from '../types';

type WizardStep = 1 | 2 | 3 | 4 | 5;

const SETUP_LEVEL_OWNER = 'setup-step2';
const STEP_LABELS = ['Pre-Check', 'Level & XO', 'Timing', 'Equalizer', 'Report'];

export const SetupScreen: React.FC = () => {
  const {
    colors,
    micPermissionGranted,
    requestMicPermission,
    routeInfo,
    refreshAudioRoutes,
    selectMicrophone,
    activeMicCalibration,
    importCalibrationForActiveMic,
    clearCalibrationFileForActiveMic,
    customTargetPoints,
    updateCustomTargetPoints,
    saveToHistory,
    renameHistory,
  } = useApp();
  const isFocused = useIsFocused();

  const [step, setStep] = useState<WizardStep>(1);

  // Step 1 State
  const [confirmedFlatDsp, setConfirmedFlatDsp] = useState(false);
  const [hasSubwoofer, setHasSubwoofer] = useState(true);
  const [targetCurveId, setTargetCurveId] = useState<TargetCurveId>('harman');
  const [eqPresetId, setEqPresetId] = useState<EqPresetId>('13');
  const [eqFreqsHz, setEqFreqsHz] = useState<number[]>(() =>
    getDefaultEqFrequencies('13'),
  );
  const [freqEditorOpen, setFreqEditorOpen] = useState(false);
  const [freqCsvText, setFreqCsvText] = useState('');
  const [customTargetSheetOpen, setCustomTargetSheetOpen] = useState(false);

  // Step 2 State (Live Pink Noise Level Check)
  const [levelCheckRunning, setLevelCheckRunning] = useState(false);
  const [levelSplDb, setLevelSplDb] = useState(0);
  const [levelClipping, setLevelClipping] = useState(false);
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const levelSplProcRef = useRef(new SplRealtimeProcessor(48000, 'C', 'fast'));
  const levelSubRef = useRef<{ remove: () => void } | null>(null);
  const levelErrSubRef = useRef<{ remove: () => void } | null>(null);
  const levelOwnedRef = useRef(false);
  const activeMicCalibrationRef = useRef(activeMicCalibration);
  activeMicCalibrationRef.current = activeMicCalibration;

  // Step 3 State (Time Alignment — zero pre-filled/placeholder distances!)
  const [manualDistanceMode, setManualDistanceMode] = useState(false);
  const [rearEnabled, setRearEnabled] = useState(true);
  const [rawArrivals, setRawArrivals] = useState<
    Partial<
      Record<
        SpeakerChannelId,
        {
          arrivalMs: number;
          snrDb: number;
          confidence: number;
          source: 'acoustic' | 'manual';
        }
      >
    >
  >({});
  const [manualCmInputs, setManualCmInputs] = useState<
    Record<SpeakerChannelId, string>
  >({
    FL: '',
    FR: '',
    RL: '',
    RR: '',
    SUB: '',
  });
  const [subXoConfirmed, setSubXoConfirmed] = useState(false);
  const [spl0Deg, setSpl0Deg] = useState<number | null>(null);
  const [spl180Deg, setSpl180Deg] = useState<number | null>(null);
  const [polarityResult, setPolarityResult] =
    useState<PolarityCheckResult | null>(null);
  const [faderResetConfirmed, setFaderResetConfirmed] = useState(false);
  const [activeMeasuringChannels, setActiveMeasuringChannels] = useState<
    SpeakerChannelId[]
  >([]);
  const [taBusy, setTaBusy] = useState(false);
  const [taError, setTaError] = useState<string | null>(null);

  // Step 4 State (Up to 3 EQ Sweep Passes)
  const [eqPasses, setEqPasses] = useState<EqPassRecord[]>([]);
  const [verifyAfterCurve, setVerifyAfterCurve] = useState<
    EqPassRecord['measuredCurve'] | null
  >(null);
  const [verifyAfterClipped, setVerifyAfterClipped] = useState(false);
  const [sweepBusy, setSweepBusy] = useState(false);
  const [sweepError, setSweepError] = useState<string | null>(null);

  // Step 5 State (Final Report & PDF)
  const [completedReport, setCompletedReport] = useState<TuningReport | null>(
    null,
  );
  const [reportNameInput, setReportNameInput] = useState('');
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);

  // Invalidate downstream EQ passes whenever target curve, EQ band centers, or system topology changes
  const invalidateEqPasses = () => {
    setEqPasses([]);
    setVerifyAfterCurve(null);
    setVerifyAfterClipped(false);
    setCompletedReport(null);
    setSweepError(null);
  };

  const handleSetHasSubwoofer = (val: boolean) => {
    if (val === hasSubwoofer) return;
    setHasSubwoofer(val);
    setRawArrivals(prev => {
      const next = { ...prev };
      delete next.SUB;
      return next;
    });
    setSubXoConfirmed(false);
    setSpl0Deg(null);
    setSpl180Deg(null);
    setPolarityResult(null);
    setFaderResetConfirmed(false);
    invalidateEqPasses();
  };

  const crossover = useMemo(
    () => computeRecommendedCrossovers(hasSubwoofer),
    [hasSubwoofer],
  );

  const computedTaChannels = useMemo(() => {
    if (manualDistanceMode) {
      const parsePositiveCm = (raw: string): number | undefined => {
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        const val = Number(trimmed);
        return Number.isFinite(val) && val > 0 ? val : undefined;
      };

      const parsed: Partial<Record<SpeakerChannelId, number>> = {};
      const fl = parsePositiveCm(manualCmInputs.FL);
      const fr = parsePositiveCm(manualCmInputs.FR);
      if (fl !== undefined) parsed.FL = fl;
      if (fr !== undefined) parsed.FR = fr;

      if (rearEnabled) {
        const rl = parsePositiveCm(manualCmInputs.RL);
        const rr = parsePositiveCm(manualCmInputs.RR);
        if (rl !== undefined) parsed.RL = rl;
        if (rr !== undefined) parsed.RR = rr;
      }
      if (hasSubwoofer) {
        const sub = parsePositiveCm(manualCmInputs.SUB);
        if (sub !== undefined) parsed.SUB = sub;
      }
      return computeDelaysFromManualDistancesCm(parsed, 20);
    }

    const filtered: typeof rawArrivals = {};
    if (rawArrivals.FL) filtered.FL = rawArrivals.FL;
    if (rawArrivals.FR) filtered.FR = rawArrivals.FR;
    if (rearEnabled) {
      if (rawArrivals.RL) filtered.RL = rawArrivals.RL;
      if (rawArrivals.RR) filtered.RR = rawArrivals.RR;
    }
    if (hasSubwoofer && rawArrivals.SUB) {
      filtered.SUB = rawArrivals.SUB;
    }
    return computeRelativeSpeakerDelays(filtered, 20);
  }, [
    manualDistanceMode,
    manualCmInputs,
    rawArrivals,
    rearEnabled,
    hasSubwoofer,
  ]);

  // Query live hardware sample rate before synthesizing stimuli to avoid 44.1 kHz / 48 kHz mismatch
  const resolveLiveHardwareSampleRate = async (): Promise<number> => {
    try {
      const info = await DSPAudioEngine.getAudioRouteInfo();
      if (info?.sampleRate && info.sampleRate > 0) {
        return info.sampleRate;
      }
    } catch {}
    return routeInfo?.sampleRate ?? 48000;
  };

  // Stop any live pink-noise level check ONLY if SetupScreen Step 2 actually started it
  const stopPinkNoiseLevelCheck = async () => {
    levelSubRef.current?.remove();
    levelSubRef.current = null;
    levelErrSubRef.current?.remove();
    levelErrSubRef.current = null;
    setLevelCheckRunning(false);

    if (!levelOwnedRef.current) {
      return;
    }
    levelOwnedRef.current = false;
    await DSPAudioEngine.releaseSignalGenerator(SETUP_LEVEL_OWNER);
    await DSPAudioEngine.releaseLiveCapture(SETUP_LEVEL_OWNER);
  };

  useEffect(() => {
    if (!isFocused || step !== 2) {
      stopPinkNoiseLevelCheck();
    }
    return () => {
      stopPinkNoiseLevelCheck();
    };
  }, [isFocused, step]);

  const togglePinkNoiseLevelCheck = async () => {
    if (levelCheckRunning) {
      await stopPinkNoiseLevelCheck();
      return;
    }

    setStep2Error(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setStep2Error(
        'Microphone permission denied. Grant access in OS Settings to check level.',
      );
      return;
    }

    try {
      levelOwnedRef.current = true;
      const cap = await DSPAudioEngine.acquireLiveCapture(
        SETUP_LEVEL_OWNER,
        2048,
      );
      levelSplProcRef.current.configure(cap.sampleRate, 'C', 'fast');
      levelSplProcRef.current.resetStats();

      await DSPAudioEngine.setOwnedSignalGenerator(SETUP_LEVEL_OWNER, {
        type: 'pink',
        frequencyHz: 1000,
        volume: 0.65,
        channel: 'stereo',
      });

      levelSubRef.current = DSPAudioEngine.onAudioFrame(ev => {
        const pcm = decodeBase64ToFloat32(ev.pcmBase64);
        const liveCal = activeMicCalibrationRef.current;
        const cal1k = interpolateMicSensitivityDb(liveCal?.points, 1000);
        const userOff = liveCal?.splOffsetDb ?? 0;
        const totalOff = NOMINAL_DBFS_TO_SPL_OFFSET_DB + userOff - cal1k;
        const res = levelSplProcRef.current.processBlock(pcm, totalOff);
        setLevelSplDb(res.currentDb);
        setLevelClipping(res.isClipping || ev.clippedSamples > 0);
      });

      levelErrSubRef.current = DSPAudioEngine.onAudioError(e => {
        levelOwnedRef.current = false;
        levelSubRef.current?.remove();
        levelSubRef.current = null;
        setLevelCheckRunning(false);
        setStep2Error(e.message);
      });

      setLevelCheckRunning(true);
    } catch (err: any) {
      await stopPinkNoiseLevelCheck();
      setStep2Error(err?.message ?? 'Unable to start pink-noise level check.');
    }
  };

  // --- Step 3 Acoustic Time Alignment Runners ---

  const measureFrontOrRearPair = async (pair: 'front' | 'rear') => {
    setTaError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setTaError('Microphone permission is required for time-alignment capture.');
      return;
    }

    const chLeft: SpeakerChannelId = pair === 'front' ? 'FL' : 'RL';
    const chRight: SpeakerChannelId = pair === 'front' ? 'FR' : 'RR';
    setActiveMeasuringChannels([chLeft, chRight]);
    setTaBusy(true);

    try {
      const sr = await resolveLiveHardwareSampleRate();
      const stim = generateHighFreqTimingPairStimulus(sr);

      const rawRes = await DSPAudioEngine.runSynchronizedMeasurement({
        stimulusLeftBase64: encodeFloat32ToBase64(stim.left),
        stimulusRightBase64: encodeFloat32ToBase64(stim.right),
        sampleRate: sr,
        preRollMs: 240,
        postRollMs: 360,
      });

      const recorded = decodeBase64ToFloat32(rawRes.recordedBase64);
      const effectiveStim =
        rawRes.sampleRate === sr
          ? stim
          : generateHighFreqTimingPairStimulus(rawRes.sampleRate);

      const analysis = analyzeStereoPairRecording(
        recorded,
        rawRes.preRollSamples,
        rawRes.hardwareLatencyMs,
        effectiveStim,
      );

      if (!analysis.ok) {
        setTaError(analysis.reason ?? 'Failed to detect speaker timing chirp.');
        return;
      }

      setRawArrivals(prev => ({
        ...prev,
        [chLeft]: {
          arrivalMs: analysis.leftArrivalMs,
          snrDb: analysis.leftSnrDb,
          confidence: analysis.leftConfidence,
          source: 'acoustic',
        },
        [chRight]: {
          arrivalMs: analysis.rightArrivalMs,
          snrDb: analysis.rightSnrDb,
          confidence: analysis.rightConfidence,
          source: 'acoustic',
        },
      }));
      setFaderResetConfirmed(false);
      invalidateEqPasses();
    } catch (err: any) {
      setTaError(err?.message ?? 'Time-alignment measurement failed.');
    } finally {
      setActiveMeasuringChannels([]);
      setTaBusy(false);
    }
  };

  const measureSubwooferDelay = async () => {
    setTaError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setTaError('Microphone permission is required.');
      return;
    }

    setActiveMeasuringChannels(['SUB']);
    setTaBusy(true);

    try {
      const sr = await resolveLiveHardwareSampleRate();
      const stim = generateSubwooferTimingStimulus(sr);

      const rawRes = await DSPAudioEngine.runSynchronizedMeasurement({
        stimulusLeftBase64: encodeFloat32ToBase64(stim.left),
        stimulusRightBase64: encodeFloat32ToBase64(stim.right),
        sampleRate: sr,
        preRollMs: 240,
        postRollMs: 420,
      });

      const recorded = decodeBase64ToFloat32(rawRes.recordedBase64);
      const effectiveStim =
        rawRes.sampleRate === sr
          ? stim
          : generateSubwooferTimingStimulus(rawRes.sampleRate);

      const analysis = analyzeSubwooferRecording(
        recorded,
        rawRes.preRollSamples,
        rawRes.hardwareLatencyMs,
        effectiveStim,
        rawArrivals.FL?.arrivalMs,
      );

      if (!analysis.ok) {
        setTaError(analysis.reason ?? 'Subwoofer 50–80 Hz tone not detected.');
        return;
      }

      setRawArrivals(prev => ({
        ...prev,
        SUB: {
          arrivalMs: analysis.subArrivalMs,
          snrDb: analysis.snrDb,
          confidence: analysis.confidence,
          source: 'acoustic',
        },
      }));
      setFaderResetConfirmed(false);
      invalidateEqPasses();
    } catch (err: any) {
      setTaError(err?.message ?? 'Subwoofer delay measurement failed.');
    } finally {
      setActiveMeasuringChannels([]);
      setTaBusy(false);
    }
  };

  const measurePolarityPhase = async (phaseDeg: 0 | 180) => {
    setTaError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setTaError('Microphone permission is required.');
      return;
    }

    setTaBusy(true);
    setActiveMeasuringChannels(['FL', 'FR', 'SUB']);

    try {
      const sr = await resolveLiveHardwareSampleRate();
      const { monoBurst, lowHz, highHz } = generatePolarityCrossoverStimulus(
        sr,
        crossover.frontRearHpfHz,
      );
      const burstB64 = encodeFloat32ToBase64(monoBurst);

      const rawRes = await DSPAudioEngine.runSynchronizedMeasurement({
        stimulusLeftBase64: burstB64,
        stimulusRightBase64: burstB64,
        sampleRate: sr,
        preRollMs: 240,
        postRollMs: 300,
      });

      const recorded = decodeBase64ToFloat32(rawRes.recordedBase64);
      const liveCal = activeMicCalibrationRef.current;
      const totalSplOff =
        NOMINAL_DBFS_TO_SPL_OFFSET_DB + (liveCal?.splOffsetDb ?? 0);

      const actualBurstSamples = Math.round(
        monoBurst.length * (rawRes.sampleRate / sr),
      );

      const bandRes = measureCrossoverBandLevelDb(
        recorded,
        rawRes.preRollSamples,
        rawRes.sampleRate,
        lowHz,
        highHz,
        totalSplOff,
        actualBurstSamples,
      );

      if (!bandRes.ok) {
        setTaError(bandRes.reason ?? 'Polarity check failed.');
        return;
      }

      if (phaseDeg === 0) {
        setSpl0Deg(bandRes.bandDb);
        if (spl180Deg !== null) {
          setPolarityResult(compareSubwooferPolarity(bandRes.bandDb, spl180Deg));
        }
      } else {
        setSpl180Deg(bandRes.bandDb);
        if (spl0Deg !== null) {
          setPolarityResult(compareSubwooferPolarity(spl0Deg, bandRes.bandDb));
        }
      }
      invalidateEqPasses();
    } catch (err: any) {
      setTaError(err?.message ?? 'Polarity measurement error.');
    } finally {
      setActiveMeasuringChannels([]);
      setTaBusy(false);
    }
  };

  const isTimeAlignmentComplete = useMemo(() => {
    const hasFront = Boolean(computedTaChannels.FL && computedTaChannels.FR);
    const hasRear =
      !rearEnabled || Boolean(computedTaChannels.RL && computedTaChannels.RR);
    const hasSub = !hasSubwoofer || Boolean(computedTaChannels.SUB);
    return hasFront && hasRear && hasSub;
  }, [computedTaChannels, rearEnabled, hasSubwoofer]);

  // --- Step 4 Acoustic Sweep & Multi-Pass EQ Runner ---

  const runEqSweepMeasurement = async (mode: 'pass' | 'replace_current') => {
    setSweepError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setSweepError('Microphone permission is required to run frequency sweep.');
      return;
    }

    setSweepBusy(true);
    try {
      const sr = await resolveLiveHardwareSampleRate();
      const stim = generateExponentialSineSweep(sr, 3.0, 20, 20000, 0.82);
      const sweepB64 = encodeFloat32ToBase64(stim.sweep);

      const rawRes = await DSPAudioEngine.runSynchronizedMeasurement({
        stimulusLeftBase64: sweepB64,
        stimulusRightBase64: sweepB64,
        sampleRate: sr,
        preRollMs: 280,
        postRollMs: 480,
      });

      const recorded = decodeBase64ToFloat32(rawRes.recordedBase64);
      const effectiveStim =
        rawRes.sampleRate === sr
          ? stim
          : generateExponentialSineSweep(
              rawRes.sampleRate,
              3.0,
              20,
              20000,
              0.82,
            );

      const liveCal = activeMicCalibrationRef.current;
      const sweepAnalysis = analyzeRecordedSweep(
        recorded,
        rawRes.preRollSamples,
        effectiveStim,
        liveCal?.points,
        liveCal?.splOffsetDb ?? 0,
        rawRes.clippedSamples,
      );

      if (!sweepAnalysis.ok) {
        setSweepError(sweepAnalysis.reason ?? 'Sweep deconvolution failed.');
        return;
      }

      const basePasses =
        mode === 'replace_current' && eqPasses.length > 0
          ? eqPasses.slice(0, -1)
          : eqPasses;

      const prevPass =
        basePasses.length > 0 ? basePasses[basePasses.length - 1] : undefined;
      const passNumber = basePasses.length + 1;

      const subGainHint = evaluateSubwooferGainSuggestion(
        sweepAnalysis.responseCurve,
        hasSubwoofer,
        targetCurveId,
        customTargetPoints,
      );

      const eqSolved = solveHeadUnitEqCorrection(
        sweepAnalysis.responseCurve,
        eqFreqsHz,
        targetCurveId,
        customTargetPoints,
        {
          hasSubwoofer,
          previousCumulativeBands: prevPass?.cumulativeBands,
          lockedReferenceLevelDb:
            basePasses.length > 0 ? basePasses[0].referenceLevelDb : undefined,
        },
      );

      const newPass: EqPassRecord = {
        passNumber,
        measuredCurve: sweepAnalysis.responseCurve,
        projectedAfterCurve: eqSolved.projectedAfterCurve,
        targetCurveAligned: eqSolved.targetCurveAligned,
        cumulativeBands: eqSolved.cumulativeBands,
        incrementalBands: eqSolved.incrementalBands,
        rmsErrorBeforeDb: eqSolved.rmsErrorBeforeDb,
        rmsErrorProjectedDb: eqSolved.rmsErrorProjectedDb,
        referenceLevelDb: eqSolved.referenceLevelDb,
        clipped: sweepAnalysis.clipped,
        subLevelSuggestion: subGainHint,
        snrDb: sweepAnalysis.snrDb,
        measuredAt: new Date().toISOString(),
      };

      setVerifyAfterCurve(null);
      setVerifyAfterClipped(false);
      setEqPasses([...basePasses, newPass]);
    } catch (err: any) {
      setSweepError(err?.message ?? 'Sweep measurement failed.');
    } finally {
      setSweepBusy(false);
    }
  };

  // Optional final verification sweep after entering current pass's EQ settings on head unit
  const runFinalVerificationOnlySweep = async () => {
    setSweepError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setSweepError('Microphone permission is required.');
      return;
    }

    setSweepBusy(true);
    try {
      const sr = await resolveLiveHardwareSampleRate();
      const stim = generateExponentialSineSweep(sr, 3.0, 20, 20000, 0.82);
      const sweepB64 = encodeFloat32ToBase64(stim.sweep);
      const rawRes = await DSPAudioEngine.runSynchronizedMeasurement({
        stimulusLeftBase64: sweepB64,
        stimulusRightBase64: sweepB64,
        sampleRate: sr,
        preRollMs: 280,
        postRollMs: 480,
      });
      const recorded = decodeBase64ToFloat32(rawRes.recordedBase64);
      const effectiveStim =
        rawRes.sampleRate === sr
          ? stim
          : generateExponentialSineSweep(rawRes.sampleRate, 3.0, 20, 20000, 0.82);
      const liveCal = activeMicCalibrationRef.current;
      const res = analyzeRecordedSweep(
        recorded,
        rawRes.preRollSamples,
        effectiveStim,
        liveCal?.points,
        liveCal?.splOffsetDb ?? 0,
        rawRes.clippedSamples,
      );
      if (!res.ok) {
        setSweepError(res.reason ?? 'Verification sweep failed.');
        return;
      }
      setVerifyAfterCurve(res.responseCurve);
      setVerifyAfterClipped(res.clipped);
    } catch (err: any) {
      setSweepError(err?.message ?? 'Verification sweep failed.');
    } finally {
      setSweepBusy(false);
    }
  };

  // --- Step 5 Finalize & Auto-Save Report ---

  const finalizeAndGenerateReport = async () => {
    if (eqPasses.length === 0) return;

    const firstPass = eqPasses[0];
    const lastPass = eqPasses[eqPasses.length - 1];
    const targetMeta =
      TARGET_CURVE_OPTIONS.find(t => t.id === targetCurveId) ??
      TARGET_CURVE_OPTIONS[0];

    // Only mark as Actual Re-measured After if verifyAfterCurve was captured AFTER final cumulativeBands were entered;
    // otherwise use lastPass.projectedAfterCurve so finalAfterCurve matches finalEqBands 100% honestly!
    const hasActualAfter = Boolean(verifyAfterCurve);
    const actualOrProjectedAfter =
      verifyAfterCurve ?? lastPass.projectedAfterCurve;

    const now = new Date();
    const defaultName = `Car DSP Tune (${targetMeta.shortLabel})`;

    const report: TuningReport = {
      id: `tune_${now.getTime()}`,
      kind: 'tuning_report',
      name: defaultName,
      createdAt: now.toISOString(),
      micName: routeInfo?.selectedInputName ?? 'Internal Microphone',
      micCalFileName: activeMicCalibration?.calFileName ?? null,
      isSplCalibrated: Boolean(
        activeMicCalibration &&
          (activeMicCalibration.splOffsetDb !== 0 ||
            activeMicCalibration.points.length > 0),
      ),
      hasSubwoofer,
      targetCurveId,
      targetCurveLabel: targetMeta.label,
      eqPresetId,
      crossover,
      timeAlignment: {
        method: manualDistanceMode ? 'manual' : 'acoustic',
        channels: computedTaChannels,
        polarityCheck: polarityResult,
        rearEnabled,
        subEnabled: hasSubwoofer,
        temperatureC: 20,
      },
      initialBeforeCurve: firstPass.measuredCurve,
      finalAfterCurve: actualOrProjectedAfter,
      projectedFinalCurve: lastPass.projectedAfterCurve,
      targetCurve: lastPass.targetCurveAligned,
      finalEqBands: lastPass.cumulativeBands,
      passes: eqPasses,
      usedActualAfterMeasurement: hasActualAfter,
    };

    setCompletedReport(report);
    setReportNameInput(defaultName);
    await saveToHistory(report);
    setStep(5);
  };

  const resetWizardForNewTune = () => {
    setConfirmedFlatDsp(false);
    setRawArrivals({});
    setManualCmInputs({ FL: '', FR: '', RL: '', RR: '', SUB: '' });
    setSubXoConfirmed(false);
    setSpl0Deg(null);
    setSpl180Deg(null);
    setPolarityResult(null);
    setFaderResetConfirmed(false);
    setEqPasses([]);
    setVerifyAfterCurve(null);
    setVerifyAfterClipped(false);
    setCompletedReport(null);
    setPdfFeedback(null);
    setStep(1);
  };

  const handleExportReportPdf = async (mode: 'save' | 'share') => {
    if (!completedReport) return;
    try {
      const { pdfBase64 } = generateTuningReportPdfBase64(completedReport);
      const res = await DSPAudioEngine.exportPdfFile({
        fileName: `${completedReport.name}.pdf`,
        pdfBase64,
        mode,
      });
      setPdfFeedback(
        mode === 'share'
          ? 'Opened native PDF Share sheet'
          : `Saved PDF to ${res.savedPath}`,
      );
    } catch (err: any) {
      Alert.alert('PDF Export Error', err?.message ?? 'Failed to export PDF.');
    }
  };

  const latestPass = eqPasses.length > 0 ? eqPasses[eqPasses.length - 1] : null;

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader
        title="Easy Auto Setup"
        subtitle={`Step ${step} of 5 • ${STEP_LABELS[step - 1]}`}
      />
      <BluetoothNoticeBanner
        onManualDistancePress={
          step === 3
            ? () => setManualDistanceMode(m => !m)
            : undefined
        }
        manualActive={manualDistanceMode}
      />

      {/* Compact 5-Step Progress Indicator */}
      <View style={styles.stepperBar}>
        {STEP_LABELS.map((lbl, idx) => {
          const sNum = (idx + 1) as WizardStep;
          const isCurr = step === sNum;
          const isDone = step > sNum;
          return (
            <View key={lbl} style={styles.stepItem}>
              <View
                style={[
                  styles.stepDot,
                  {
                    backgroundColor: isDone || isCurr
                      ? colors.primary
                      : colors.surfaceMuted,
                    borderColor: isDone || isCurr
                      ? colors.primary
                      : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.stepDotText,
                    { color: isDone || isCurr ? '#04120E' : colors.textMuted },
                  ]}
                >
                  {sNum}
                </Text>
              </View>
              <Text
                style={[
                  styles.stepCaption,
                  {
                    color: isCurr
                      ? colors.primary
                      : isDone
                      ? colors.textSecondary
                      : colors.textMuted,
                  },
                ]}
                numberOfLines={1}
              >
                {lbl}
              </Text>
            </View>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        {/* ==================== STEP 1: PRE-CHECK & SETUP ==================== */}
        {step === 1 ? (
          <View style={styles.stack}>
            {/* Pre-check Flat Confirmation */}
            <TouchableOpacity
              onPress={() => setConfirmedFlatDsp(v => !v)}
              style={[
                styles.checkCard,
                {
                  backgroundColor: confirmedFlatDsp
                    ? colors.primaryMuted
                    : colors.surface,
                  borderColor: confirmedFlatDsp ? colors.primary : colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    backgroundColor: confirmedFlatDsp
                      ? colors.primary
                      : 'transparent',
                    borderColor: confirmedFlatDsp
                      ? colors.primary
                      : colors.textMuted,
                  },
                ]}
              >
                {confirmedFlatDsp ? (
                  <Text style={styles.checkmark}>✓</Text>
                ) : null}
              </View>
              <View style={styles.checkTextCol}>
                <Text style={[styles.checkTitle, { color: colors.text }]}>
                  Head Unit Time Alignment & EQ are Flat (0)
                </Text>
                <Text
                  style={[styles.checkSub, { color: colors.textSecondary }]}
                >
                  Confirm all delays = 0 ms, EQ = 0 dB, loudness/bass boost off.
                </Text>
              </View>
            </TouchableOpacity>

            {/* Subwoofer Installed */}
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.cardLabel, { color: colors.text }]}>
                Subwoofer Installed
              </Text>
              <View style={styles.twoColRow}>
                {[
                  { val: true, label: 'Yes (Sub + Doors)' },
                  { val: false, label: 'No (Doors Only)' },
                ].map(opt => {
                  const sel = hasSubwoofer === opt.val;
                  return (
                    <TouchableOpacity
                      key={opt.label}
                      onPress={() => handleSetHasSubwoofer(opt.val)}
                      style={[
                        styles.togglePill,
                        {
                          backgroundColor: sel
                            ? colors.primary
                            : colors.surfaceMuted,
                          borderColor: sel ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.togglePillText,
                          { color: sel ? '#04120E' : colors.text },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Microphone & Calibration File */}
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.rowBetween}>
                <Text style={[styles.cardLabel, { color: colors.text }]}>
                  Microphone & Calibration
                </Text>
                <TouchableOpacity onPress={refreshAudioRoutes}>
                  <Text style={[styles.linkText, { color: colors.accentBlue }]}>
                    Refresh Mics
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.wrapRow}>
                {(routeInfo?.inputs ?? []).map(inp => {
                  const sel = inp.id === routeInfo?.selectedInputId;
                  return (
                    <TouchableOpacity
                      key={inp.id}
                      onPress={() => selectMicrophone(inp.id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: sel
                            ? colors.primary
                            : colors.surfaceMuted,
                          borderColor: sel ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: sel ? '#04120E' : colors.text },
                        ]}
                      >
                        {inp.category === 'internal' ? 'Internal: ' : 'External: '}
                        {inp.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.calRow}>
                <TouchableOpacity
                  onPress={async () => {
                    const res = await importCalibrationForActiveMic();
                    if (!res.ok && res.message !== 'Cancelled') {
                      Alert.alert('Calibration Import', res.message);
                    } else if (res.ok) {
                      invalidateEqPasses();
                    }
                  }}
                  style={[
                    styles.calBtn,
                    {
                      backgroundColor: colors.surfaceMuted,
                      borderColor: colors.primary,
                    },
                  ]}
                >
                  <Text style={[styles.calBtnText, { color: colors.primary }]}>
                    {activeMicCalibration?.calFileName
                      ? `Loaded: ${activeMicCalibration.calFileName} (${activeMicCalibration.points.length} pts)`
                      : 'Load Optional .cal / .txt File'}
                  </Text>
                </TouchableOpacity>

                {activeMicCalibration?.calFileName ? (
                  <TouchableOpacity
                    onPress={() => {
                      clearCalibrationFileForActiveMic();
                      invalidateEqPasses();
                    }}
                    style={[
                      styles.clearCalBtn,
                      {
                        backgroundColor: colors.dangerBg,
                        borderColor: colors.danger,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.calBtnText, { color: colors.danger }]}
                    >
                      Clear
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {/* Target Curve Selection */}
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.rowBetween}>
                <Text style={[styles.cardLabel, { color: colors.text }]}>
                  Target Curve
                </Text>
                {targetCurveId === 'custom' ? (
                  <TouchableOpacity
                    onPress={() => setCustomTargetSheetOpen(true)}
                  >
                    <Text style={[styles.linkText, { color: colors.primary }]}>
                      Edit Custom Curve
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.wrapRow}>
                {TARGET_CURVE_OPTIONS.map(tc => {
                  const sel = targetCurveId === tc.id;
                  return (
                    <TouchableOpacity
                      key={tc.id}
                      onPress={() => {
                        if (tc.id !== targetCurveId) {
                          setTargetCurveId(tc.id);
                          invalidateEqPasses();
                        }
                        if (tc.id === 'custom') {
                          setCustomTargetSheetOpen(true);
                        }
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: sel
                            ? colors.primary
                            : colors.surfaceMuted,
                          borderColor: sel ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: sel ? '#04120E' : colors.text },
                        ]}
                      >
                        {tc.shortLabel}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Head Unit EQ Type & Editable Center Frequencies */}
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.rowBetween}>
                <Text style={[styles.cardLabel, { color: colors.text }]}>
                  Head Unit EQ ({eqFreqsHz.length} Bands)
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setFreqCsvText(eqFreqsHz.join(', '));
                    setFreqEditorOpen(true);
                  }}
                >
                  <Text style={[styles.linkText, { color: colors.primary }]}>
                    Edit Hz Centers
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.wrapRow}>
                {(['8', '10', '13', '15', '31', 'custom'] as EqPresetId[]).map(
                  pId => {
                    const sel = eqPresetId === pId;
                    return (
                      <TouchableOpacity
                        key={pId}
                        onPress={() => {
                          setEqPresetId(pId);
                          const defaults = getDefaultEqFrequencies(pId);
                          setEqFreqsHz(defaults);
                          invalidateEqPasses();
                          if (pId === 'custom') {
                            setFreqCsvText(defaults.join(', '));
                            setFreqEditorOpen(true);
                          }
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: sel
                              ? colors.primary
                              : colors.surfaceMuted,
                            borderColor: sel ? colors.primary : colors.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: sel ? '#04120E' : colors.text },
                          ]}
                        >
                          {pId === 'custom' ? 'Custom' : `${pId}-Band`}
                        </Text>
                      </TouchableOpacity>
                    );
                  },
                )}
              </View>

              <Text
                style={[styles.freqPreview, { color: colors.textSecondary }]}
                numberOfLines={2}
              >
                Hz:{' '}
                {eqFreqsHz
                  .map(f => (f >= 1000 ? `${f / 1000}k` : `${f}`))
                  .join(' • ')}
              </Text>
            </View>

            <TouchableOpacity
              disabled={!confirmedFlatDsp}
              onPress={() => setStep(2)}
              style={[
                styles.ctaBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: confirmedFlatDsp ? 1 : 0.4,
                },
              ]}
            >
              <Text style={styles.ctaBtnText}>
                Next: Crossovers & Level Check →
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* ==================== STEP 2: CROSSOVER, MIC & VOLUME CHECK ==================== */}
        {step === 2 ? (
          <View style={styles.stack}>
            <CrossoverDiagram crossover={crossover} />
            <MicPlacementVisual />

            <PinkNoiseLevelMeter
              currentSplDb={levelSplDb}
              isClipping={levelClipping}
              isRunning={levelCheckRunning}
            />

            {step2Error ? (
              <View
                style={[
                  styles.errCard,
                  {
                    backgroundColor: colors.dangerBg,
                    borderColor: colors.danger,
                  },
                ]}
              >
                <Text style={[styles.errText, { color: colors.danger }]}>
                  {step2Error}
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              onPress={togglePinkNoiseLevelCheck}
              style={[
                styles.secondaryCta,
                {
                  backgroundColor: levelCheckRunning
                    ? colors.warning
                    : colors.surface,
                  borderColor: levelCheckRunning
                    ? colors.warning
                    : colors.primary,
                },
              ]}
            >
              <Text
                style={[
                  styles.secondaryCtaText,
                  {
                    color: levelCheckRunning ? '#090D14' : colors.primary,
                  },
                ]}
              >
                {levelCheckRunning
                  ? 'Stop Pink Noise'
                  : 'Play Pink Noise & Check Level'}
              </Text>
            </TouchableOpacity>

            <View style={styles.navRow}>
              <TouchableOpacity
                onPress={async () => {
                  await stopPinkNoiseLevelCheck();
                  setStep(1);
                }}
                style={[
                  styles.backBtn,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.backBtnText, { color: colors.text }]}>
                  ← Back
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={async () => {
                  await stopPinkNoiseLevelCheck();
                  setStep(3);
                }}
                style={[styles.nextBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={styles.ctaBtnText}>Next: Time Alignment →</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* ==================== STEP 3: TIME ALIGNMENT ==================== */}
        {step === 3 ? (
          <View style={styles.stack}>
            {/* Acoustic vs Manual Distance Fallback Toggle */}
            <View style={styles.twoColRow}>
              <TouchableOpacity
                onPress={() => setManualDistanceMode(false)}
                style={[
                  styles.togglePill,
                  {
                    backgroundColor: !manualDistanceMode
                      ? colors.primary
                      : colors.surface,
                    borderColor: !manualDistanceMode
                      ? colors.primary
                      : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.togglePillText,
                    { color: !manualDistanceMode ? '#04120E' : colors.text },
                  ]}
                >
                  Acoustic Mic Measure
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setManualDistanceMode(true)}
                style={[
                  styles.togglePill,
                  {
                    backgroundColor: manualDistanceMode
                      ? colors.primary
                      : colors.surface,
                    borderColor: manualDistanceMode
                      ? colors.primary
                      : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.togglePillText,
                    { color: manualDistanceMode ? '#04120E' : colors.text },
                  ]}
                >
                  Manual Distance (cm)
                </Text>
              </TouchableOpacity>
            </View>

            {taError ? (
              <View
                style={[
                  styles.errCard,
                  {
                    backgroundColor: colors.dangerBg,
                    borderColor: colors.danger,
                  },
                ]}
              >
                <Text style={[styles.errText, { color: colors.danger }]}>
                  {taError}
                </Text>
              </View>
            ) : null}

            {!manualDistanceMode ? (
              <>
                {/* 3A: Front Speakers (FL & FR) */}
                <FaderGraphic
                  position="front"
                  caption="1. Set Fader to FRONT (rear disabled), then measure FL & FR."
                />
                <TouchableOpacity
                  disabled={taBusy}
                  onPress={() => measureFrontOrRearPair('front')}
                  style={[
                    styles.measureActionBtn,
                    {
                      backgroundColor:
                        rawArrivals.FL && rawArrivals.FR
                          ? colors.surface
                          : colors.primary,
                      borderColor: colors.primary,
                    },
                  ]}
                >
                  {taBusy && activeMeasuringChannels.includes('FL') ? (
                    <ActivityIndicator color="#04120E" />
                  ) : (
                    <Text
                      style={[
                        styles.measureActionText,
                        {
                          color:
                            rawArrivals.FL && rawArrivals.FR
                              ? colors.primary
                              : '#04120E',
                        },
                      ]}
                    >
                      {rawArrivals.FL && rawArrivals.FR
                        ? '✓ Re-measure Front (FL & FR)'
                        : 'Measure Front (FL & FR)'}
                    </Text>
                  )}
                </TouchableOpacity>

                {/* 3B: Rear Speakers (RL & RR) */}
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardLabel, { color: colors.text }]}>
                    Rear Speakers
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setRearEnabled(r => !r);
                      setFaderResetConfirmed(false);
                      invalidateEqPasses();
                    }}
                  >
                    <Text
                      style={[styles.linkText, { color: colors.accentBlue }]}
                    >
                      {rearEnabled
                        ? 'No Rear Speakers? Skip Rear'
                        : 'Enable Rear Speakers'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {rearEnabled ? (
                  <>
                    <FaderGraphic
                      position="rear"
                      caption="2. Set Fader to REAR (front disabled), then measure RL & RR."
                    />
                    <TouchableOpacity
                      disabled={taBusy}
                      onPress={() => measureFrontOrRearPair('rear')}
                      style={[
                        styles.measureActionBtn,
                        {
                          backgroundColor:
                            rawArrivals.RL && rawArrivals.RR
                              ? colors.surface
                              : colors.primary,
                          borderColor: colors.primary,
                        },
                      ]}
                    >
                      {taBusy && activeMeasuringChannels.includes('RL') ? (
                        <ActivityIndicator color="#04120E" />
                      ) : (
                        <Text
                          style={[
                            styles.measureActionText,
                            {
                              color:
                                rawArrivals.RL && rawArrivals.RR
                                  ? colors.primary
                                  : '#04120E',
                            },
                          ]}
                        >
                          {rawArrivals.RL && rawArrivals.RR
                            ? '✓ Re-measure Rear (RL & RR)'
                            : 'Measure Rear (RL & RR)'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </>
                ) : null}

                {/* 3C: Subwoofer Timing + Optional 0°/180° Polarity Check */}
                {hasSubwoofer ? (
                  <View
                    style={[
                      styles.card,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.cardLabel, { color: colors.text }]}>
                      3. Subwoofer (50–80 Hz) & Polarity
                    </Text>

                    <TouchableOpacity
                      onPress={() => setSubXoConfirmed(v => !v)}
                      style={styles.inlineCheckRow}
                    >
                      <View
                        style={[
                          styles.checkboxSmall,
                          {
                            backgroundColor: subXoConfirmed
                              ? colors.primary
                              : 'transparent',
                            borderColor: subXoConfirmed
                              ? colors.primary
                              : colors.textMuted,
                          },
                        ]}
                      >
                        {subXoConfirmed ? (
                          <Text style={styles.checkmarkSmall}>✓</Text>
                        ) : null}
                      </View>
                      <Text
                        style={[
                          styles.inlineCheckText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Sub enabled, HPF ({crossover.frontRearHpfHz} Hz) on doors,
                        LPF ({crossover.subLpfHz} Hz) on sub
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      disabled={taBusy || !subXoConfirmed}
                      onPress={measureSubwooferDelay}
                      style={[
                        styles.measureActionBtn,
                        {
                          backgroundColor: rawArrivals.SUB
                            ? colors.surfaceMuted
                            : colors.primary,
                          borderColor: colors.primary,
                          opacity: subXoConfirmed ? 1 : 0.45,
                        },
                      ]}
                    >
                      {taBusy && activeMeasuringChannels.includes('SUB') &&
                      activeMeasuringChannels.length === 1 ? (
                        <ActivityIndicator color="#04120E" />
                      ) : (
                        <Text
                          style={[
                            styles.measureActionText,
                            {
                              color: rawArrivals.SUB
                                ? colors.primary
                                : '#04120E',
                            },
                          ]}
                        >
                          {rawArrivals.SUB
                            ? '✓ Re-measure Sub Delay (50–80 Hz)'
                            : 'Measure Sub Delay (50–80 Hz)'}
                        </Text>
                      )}
                    </TouchableOpacity>

                    {/* Optional 0° / 180° Polarity Check */}
                    <Text
                      style={[
                        styles.subHeading,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Optional 0° / 180° Polarity Check
                    </Text>
                    <View style={styles.twoColRow}>
                      <TouchableOpacity
                        disabled={taBusy || !subXoConfirmed}
                        onPress={() => measurePolarityPhase(0)}
                        style={[
                          styles.togglePill,
                          {
                            backgroundColor: colors.surfaceMuted,
                            borderColor:
                              spl0Deg !== null ? colors.primary : colors.border,
                            opacity: subXoConfirmed ? 1 : 0.45,
                          },
                        ]}
                      >
                        <Text
                          style={[styles.togglePillText, { color: colors.text }]}
                        >
                          {spl0Deg !== null
                            ? `0°: ${spl0Deg.toFixed(1)} dB`
                            : 'Measure 0°'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        disabled={taBusy || !subXoConfirmed}
                        onPress={() => measurePolarityPhase(180)}
                        style={[
                          styles.togglePill,
                          {
                            backgroundColor: colors.surfaceMuted,
                            borderColor:
                              spl180Deg !== null
                                ? colors.primary
                                : colors.border,
                            opacity: subXoConfirmed ? 1 : 0.45,
                          },
                        ]}
                      >
                        <Text
                          style={[styles.togglePillText, { color: colors.text }]}
                        >
                          {spl180Deg !== null
                            ? `180°: ${spl180Deg.toFixed(1)} dB`
                            : 'Measure 180°'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {polarityResult ? (
                      <View
                        style={[
                          styles.polResultBanner,
                          {
                            backgroundColor: colors.primaryMuted,
                            borderColor: colors.primary,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.polResultText,
                            { color: colors.primary },
                          ]}
                        >
                          Recommended Polarity: {polarityResult.recommendedPhase}°
                          (+{polarityResult.gainDifferenceDb.toFixed(1)} dB
                          crossover summation)
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : (
              /* Manual Distance Fallback Inputs (cm) */
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardLabel, { color: colors.text }]}>
                    Speaker Distance to Driver Ear (cm)
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setRearEnabled(r => !r);
                      setFaderResetConfirmed(false);
                      invalidateEqPasses();
                    }}
                  >
                    <Text
                      style={[styles.linkText, { color: colors.accentBlue }]}
                    >
                      {rearEnabled ? 'Skip Rear' : 'Enable Rear'}
                    </Text>
                  </TouchableOpacity>
                </View>
                {(
                  [
                    { id: 'FL', label: 'Front Left (FL)', show: true },
                    { id: 'FR', label: 'Front Right (FR)', show: true },
                    { id: 'RL', label: 'Rear Left (RL)', show: rearEnabled },
                    { id: 'RR', label: 'Rear Right (RR)', show: rearEnabled },
                    { id: 'SUB', label: 'Subwoofer (SUB)', show: hasSubwoofer },
                  ] as Array<{
                    id: SpeakerChannelId;
                    label: string;
                    show: boolean;
                  }>
                )
                  .filter(x => x.show)
                  .map(sp => (
                    <View key={sp.id} style={styles.distInputRow}>
                      <Text
                        style={[
                          styles.distLabel,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {sp.label}
                      </Text>
                      <TextInput
                        value={manualCmInputs[sp.id]}
                        onChangeText={txt => {
                          setManualCmInputs(p => ({ ...p, [sp.id]: txt }));
                          setFaderResetConfirmed(false);
                          invalidateEqPasses();
                        }}
                        placeholder="Enter cm"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="decimal-pad"
                        style={[
                          styles.distInput,
                          {
                            color: colors.text,
                            backgroundColor: colors.surfaceMuted,
                            borderColor: colors.border,
                          },
                        ]}
                      />
                      <Text
                        style={[styles.cmUnit, { color: colors.textMuted }]}
                      >
                        cm
                      </Text>
                    </View>
                  ))}
              </View>
            )}

            {/* Top-Down Car Cabin Diagram showing all ms & cm delays */}
            <CarCabinDiagram
              channels={computedTaChannels}
              hasSubwoofer={hasSubwoofer}
              rearEnabled={rearEnabled}
              activeChannels={activeMeasuringChannels}
            />

            {/* Enter Delays & Reset Fader Confirmation */}
            <FaderGraphic
              position="center"
              caption="Enter delays above on your head unit, then reset Fader & Balance to CENTER."
            />

            <TouchableOpacity
              onPress={() => setFaderResetConfirmed(v => !v)}
              style={[
                styles.checkCard,
                {
                  backgroundColor: faderResetConfirmed
                    ? colors.primaryMuted
                    : colors.surface,
                  borderColor: faderResetConfirmed
                    ? colors.primary
                    : colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    backgroundColor: faderResetConfirmed
                      ? colors.primary
                      : 'transparent',
                    borderColor: faderResetConfirmed
                      ? colors.primary
                      : colors.textMuted,
                  },
                ]}
              >
                {faderResetConfirmed ? (
                  <Text style={styles.checkmark}>✓</Text>
                ) : null}
              </View>
              <Text style={[styles.checkTitle, { color: colors.text, flex: 1 }]}>
                Delays entered on head unit & Fader/Balance reset to Center
              </Text>
            </TouchableOpacity>

            <View style={styles.navRow}>
              <TouchableOpacity
                onPress={() => setStep(2)}
                style={[
                  styles.backBtn,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.backBtnText, { color: colors.text }]}>
                  ← Back
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                disabled={!isTimeAlignmentComplete || !faderResetConfirmed}
                onPress={() => setStep(4)}
                style={[
                  styles.nextBtn,
                  {
                    backgroundColor: colors.primary,
                    opacity:
                      isTimeAlignmentComplete && faderResetConfirmed ? 1 : 0.4,
                  },
                ]}
              >
                <Text style={styles.ctaBtnText}>Next: Equalizer →</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* ==================== STEP 4: EQUALIZER CORRECTION (UP TO 3 PASSES) ==================== */}
        {step === 4 ? (
          <View style={styles.stack}>
            <View
              style={[
                styles.passHeader,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.passBadgeText, { color: colors.primary }]}>
                {eqPasses.length === 0
                  ? 'PASS 1 OF 3 • INITIAL SWEEP'
                  : `PASS ${eqPasses.length} OF 3 • RMS ERROR ${latestPass?.rmsErrorBeforeDb.toFixed(
                      1,
                    )} → ${latestPass?.rmsErrorProjectedDb.toFixed(1)} dB`}
              </Text>
            </View>

            {sweepError ? (
              <View
                style={[
                  styles.errCard,
                  {
                    backgroundColor: colors.dangerBg,
                    borderColor: colors.danger,
                  },
                ]}
              >
                <Text style={[styles.errText, { color: colors.danger }]}>
                  {sweepError}
                </Text>
              </View>
            ) : null}

            {latestPass?.clipped || verifyAfterClipped ? (
              <View
                style={[
                  styles.errCard,
                  {
                    backgroundColor: colors.dangerBg,
                    borderColor: colors.danger,
                  },
                ]}
              >
                <Text style={[styles.errText, { color: colors.danger }]}>
                  Microphone clipping detected during sweep! Lower head unit volume
                  1–2 clicks and re-sweep for accurate EQ.
                </Text>
              </View>
            ) : null}

            {/* One-line Subwoofer Gain Suggestion if bass level is far off midrange */}
            {latestPass?.subLevelSuggestion ? (
              <View
                style={[
                  styles.subHintBanner,
                  {
                    backgroundColor: colors.warningBg,
                    borderColor: colors.warning,
                  },
                ]}
              >
                <Text style={[styles.subHintText, { color: colors.text }]}>
                  {latestPass.subLevelSuggestion}
                </Text>
                <TouchableOpacity
                  disabled={sweepBusy}
                  onPress={() => runEqSweepMeasurement('replace_current')}
                  style={[
                    styles.resweepBtn,
                    { backgroundColor: colors.warning },
                  ]}
                >
                  <Text style={styles.resweepBtnText}>Re-Sweep</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* Before / Projected After / Actual After / Target Graph */}
            <FrequencyResponseChart
              height={235}
              series={
                latestPass
                  ? [
                      {
                        id: 'initialBefore',
                        label: 'Before',
                        color: colors.chartBefore,
                        points: eqPasses[0].measuredCurve,
                      },
                      ...(verifyAfterCurve
                        ? [
                            {
                              id: 'verifiedAfter',
                              label: 'Actual After',
                              color: colors.chartAfter,
                              points: verifyAfterCurve,
                              strokeWidth: 2.3,
                            },
                          ]
                        : eqPasses.length >= 2
                        ? [
                            {
                              id: 'actualAfter',
                              label: `Measured (Pass ${latestPass.passNumber})`,
                              color: colors.chartAfter,
                              points: latestPass.measuredCurve,
                              strokeWidth: 2.2,
                            },
                          ]
                        : []),
                      {
                        id: 'projected',
                        label: 'Projected After',
                        color: colors.chartProjected,
                        points: latestPass.projectedAfterCurve,
                        strokeWidth: 2,
                      },
                      {
                        id: 'target',
                        label: 'Target',
                        color: colors.chartTarget,
                        points: latestPass.targetCurveAligned,
                        dashed: true,
                      },
                    ]
                  : []
              }
              emptyMessage="Tap 'Measure Frequency Sweep' to capture cabin response (20 Hz – 20 kHz)."
            />

            {eqPasses.length === 0 ? (
              <TouchableOpacity
                disabled={sweepBusy}
                onPress={() => runEqSweepMeasurement('pass')}
                style={[styles.ctaBtn, { backgroundColor: colors.primary }]}
              >
                {sweepBusy ? (
                  <ActivityIndicator color="#04120E" />
                ) : (
                  <Text style={styles.ctaBtnText}>
                    Measure Frequency Sweep (20 Hz – 20 kHz)
                  </Text>
                )}
              </TouchableOpacity>
            ) : latestPass ? (
              <>
                {/* Head Unit Boost / Cut Table */}
                <View
                  style={[
                    styles.card,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.cardLabel, { color: colors.text }]}>
                    Enter These EQ Values on Head Unit
                  </Text>
                  <View style={styles.eqGrid}>
                    {latestPass.cumulativeBands.map(b => {
                      const isBoost = b.gainDb > 0.05;
                      const isCut = b.gainDb < -0.05;
                      return (
                        <View
                          key={`eq-band-${b.freqHz}`}
                          style={[
                            styles.eqCell,
                            {
                              backgroundColor: colors.surfaceMuted,
                              borderColor: isBoost
                                ? colors.primary
                                : isCut
                                ? colors.danger
                                : colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.eqHzText,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {b.freqHz >= 1000
                              ? `${b.freqHz / 1000}k`
                              : b.freqHz}{' '}
                            Hz
                          </Text>
                          <Text
                            style={[
                              styles.eqDbText,
                              {
                                color: isBoost
                                  ? colors.primary
                                  : isCut
                                  ? colors.danger
                                  : colors.text,
                              },
                            ]}
                          >
                            {b.gainDb > 0
                              ? `+${b.gainDb.toFixed(1)}`
                              : b.gainDb.toFixed(1)}{' '}
                            dB
                          </Text>
                          {eqPasses.length >= 2 &&
                          b.deltaDb !== undefined &&
                          Math.abs(b.deltaDb) > 0.01 ? (
                            <Text
                              style={[
                                styles.eqDeltaText,
                                { color: colors.textMuted },
                              ]}
                            >
                              ({b.deltaDb > 0 ? `+${b.deltaDb}` : b.deltaDb} Δ)
                            </Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </View>

                {!verifyAfterCurve ? (
                  <TouchableOpacity
                    disabled={sweepBusy}
                    onPress={runFinalVerificationOnlySweep}
                    style={[
                      styles.secondaryCta,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    {sweepBusy ? (
                      <ActivityIndicator color={colors.primary} />
                    ) : (
                      <Text
                        style={[
                          styles.secondaryCtaText,
                          { color: colors.primary },
                        ]}
                      >
                        Verify Actual Post-EQ Response (Optional)
                      </Text>
                    )}
                  </TouchableOpacity>
                ) : null}

                {/* Re-measure Next Pass (up to 3 passes) or Finish */}
                <View style={styles.twoColRow}>
                  {eqPasses.length < 3 ? (
                    <TouchableOpacity
                      disabled={sweepBusy}
                      onPress={() => runEqSweepMeasurement('pass')}
                      style={[
                        styles.secondaryCta,
                        {
                          flex: 1,
                          backgroundColor: colors.surface,
                          borderColor: colors.accentBlue,
                        },
                      ]}
                    >
                      {sweepBusy ? (
                        <ActivityIndicator color={colors.accentBlue} />
                      ) : (
                        <Text
                          style={[
                            styles.secondaryCtaText,
                            { color: colors.accentBlue },
                          ]}
                        >
                          Next: Re-measure ({eqPasses.length + 1}/3)
                        </Text>
                      )}
                    </TouchableOpacity>
                  ) : null}

                  <TouchableOpacity
                    disabled={sweepBusy}
                    onPress={finalizeAndGenerateReport}
                    style={[
                      styles.ctaBtn,
                      { flex: 1, backgroundColor: colors.primary },
                    ]}
                  >
                    <Text style={styles.ctaBtnText}>Finish → Report</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : null}

            <TouchableOpacity
              disabled={sweepBusy}
              onPress={() => setStep(3)}
              style={[
                styles.backBtn,
                {
                  alignSelf: 'flex-start',
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.backBtnText, { color: colors.text }]}>
                ← Back to Time Alignment
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* ==================== STEP 5: FINAL REPORT & PDF EXPORT ==================== */}
        {step === 5 && completedReport ? (
          <View style={styles.stack}>
            {/* Auto-saved badge & inline report rename */}
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.savedBadge, { color: colors.primary }]}>
                ✓ Automatically Saved to History
              </Text>
              <View style={styles.renameInlineRow}>
                <TextInput
                  value={reportNameInput}
                  onChangeText={setReportNameInput}
                  style={[
                    styles.reportNameBox,
                    {
                      color: colors.text,
                      backgroundColor: colors.surfaceMuted,
                      borderColor: colors.border,
                    },
                  ]}
                />
                <TouchableOpacity
                  onPress={async () => {
                    const trimmed = reportNameInput.trim();
                    if (!trimmed) return;
                    const updated = { ...completedReport, name: trimmed };
                    setCompletedReport(updated);
                    await renameHistory(completedReport.id, trimmed);
                  }}
                  style={[
                    styles.saveNameBtn,
                    { backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={styles.saveNameBtnText}>Rename</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Final Before / After / Target Chart */}
            <FrequencyResponseChart
              height={225}
              series={[
                {
                  id: 'rep-before',
                  label: 'Before',
                  color: colors.chartBefore,
                  points: completedReport.initialBeforeCurve,
                },
                {
                  id: 'rep-target',
                  label: 'Target',
                  color: colors.chartTarget,
                  points: completedReport.targetCurve,
                  dashed: true,
                },
                {
                  id: 'rep-after',
                  label: completedReport.usedActualAfterMeasurement
                    ? 'Actual After'
                    : 'Projected After',
                  color: colors.chartAfter,
                  points: completedReport.finalAfterCurve,
                  strokeWidth: 2.4,
                },
              ]}
            />

            {/* Crossover Summary */}
            <CrossoverDiagram crossover={completedReport.crossover} />

            {/* Subwoofer Polarity Result if measured */}
            {completedReport.timeAlignment.polarityCheck ? (
              <View
                style={[
                  styles.polResultBanner,
                  {
                    backgroundColor: colors.primaryMuted,
                    borderColor: colors.primary,
                  },
                ]}
              >
                <Text
                  style={[styles.polResultText, { color: colors.primary }]}
                >
                  Subwoofer Polarity:{' '}
                  {completedReport.timeAlignment.polarityCheck.recommendedPhase}°
                  (+
                  {completedReport.timeAlignment.polarityCheck.gainDifferenceDb.toFixed(
                    1,
                  )}{' '}
                  dB XO sum • 0°:{' '}
                  {completedReport.timeAlignment.polarityCheck.spl0DegDb.toFixed(
                    1,
                  )}{' '}
                  dB vs 180°:{' '}
                  {completedReport.timeAlignment.polarityCheck.spl180DegDb.toFixed(
                    1,
                  )}{' '}
                  dB)
                </Text>
              </View>
            ) : null}

            {/* Time Alignment Cabin Diagram */}
            <CarCabinDiagram
              channels={completedReport.timeAlignment.channels}
              hasSubwoofer={completedReport.hasSubwoofer}
              rearEnabled={completedReport.timeAlignment.rearEnabled}
            />

            {/* Final Head-Unit EQ Settings */}
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.cardLabel, { color: colors.text }]}>
                Final Head Unit EQ ({completedReport.finalEqBands.length}-Band)
              </Text>
              <View style={styles.eqGrid}>
                {completedReport.finalEqBands.map(b => (
                  <View
                    key={`final-eq-${b.freqHz}`}
                    style={[
                      styles.eqCell,
                      {
                        backgroundColor: colors.surfaceMuted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.eqHzText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {b.freqHz >= 1000 ? `${b.freqHz / 1000}k` : b.freqHz} Hz
                    </Text>
                    <Text
                      style={[
                        styles.eqDbText,
                        {
                          color:
                            b.gainDb > 0.05
                              ? colors.primary
                              : b.gainDb < -0.05
                              ? colors.danger
                              : colors.text,
                        },
                      ]}
                    >
                      {b.gainDb > 0
                        ? `+${b.gainDb.toFixed(1)}`
                        : b.gainDb.toFixed(1)}{' '}
                      dB
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            {pdfFeedback ? (
              <View
                style={[
                  styles.polResultBanner,
                  {
                    backgroundColor: colors.successBg,
                    borderColor: colors.success,
                  },
                ]}
              >
                <Text
                  style={[styles.polResultText, { color: colors.success }]}
                >
                  {pdfFeedback}
                </Text>
              </View>
            ) : null}

            {/* PDF Download & Share Buttons */}
            <View style={styles.twoColRow}>
              <TouchableOpacity
                onPress={() => handleExportReportPdf('save')}
                style={[
                  styles.ctaBtn,
                  { flex: 1, backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.ctaBtnText}>Download PDF</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => handleExportReportPdf('share')}
                style={[
                  styles.ctaBtn,
                  { flex: 1, backgroundColor: colors.accentBlue },
                ]}
              >
                <Text style={styles.ctaBtnText}>Share PDF</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={resetWizardForNewTune}
              style={[
                styles.secondaryCta,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.secondaryCtaText, { color: colors.text }]}>
                Start New Auto-Setup Session
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </ScrollView>

      {/* Slide-up Editable Center Frequencies Sheet */}
      <SlideUpSheet
        visible={freqEditorOpen}
        title="Edit Head Unit EQ Frequencies (Hz)"
        onClose={() => setFreqEditorOpen(false)}
      >
        <Text
          style={[styles.sheetHint, { color: colors.textSecondary }]}
        >
          Enter comma-separated center frequencies in Hz (20 – 20000 Hz), e.g. 50, 80, 125, 250, 500, 1000, 2500, 6300, 12500:
        </Text>
        <TextInput
          value={freqCsvText}
          onChangeText={setFreqCsvText}
          multiline
          keyboardType="numbers-and-punctuation"
          style={[
            styles.csvInput,
            {
              color: colors.text,
              backgroundColor: colors.surfaceMuted,
              borderColor: colors.border,
            },
          ]}
        />
        <TouchableOpacity
          onPress={() => {
            const parsed = freqCsvText
              .split(/[\s,;]+/)
              .map(tok => Number(tok.trim()))
              .filter(n => Number.isFinite(n) && n >= 16 && n <= 20000);
            const uniqueSorted = Array.from(new Set(parsed)).sort(
              (a, b) => a - b,
            );
            if (uniqueSorted.length < 3) {
              Alert.alert(
                'EQ Bands',
                'Enter at least 3 valid frequencies between 16 Hz and 20,000 Hz.',
              );
              return;
            }
            setEqFreqsHz(uniqueSorted);
            invalidateEqPasses();
            setFreqEditorOpen(false);
          }}
          style={[
            styles.ctaBtn,
            { backgroundColor: colors.primary, marginTop: 12 },
          ]}
        >
          <Text style={styles.ctaBtnText}>Apply Center Frequencies</Text>
        </TouchableOpacity>
      </SlideUpSheet>

      {/* Slide-up Custom Target Curve Editor Sheet */}
      <SlideUpSheet
        visible={customTargetSheetOpen}
        title="Custom Target Curve (dB)"
        onClose={() => setCustomTargetSheetOpen(false)}
      >
        {customTargetPoints.map((pt, idx) => (
          <View key={`cust-${pt.freqHz}`} style={styles.customPtRow}>
            <Text style={[styles.customPtHz, { color: colors.text }]}>
              {pt.freqHz >= 1000 ? `${pt.freqHz / 1000} kHz` : `${pt.freqHz} Hz`}
            </Text>
            <View style={styles.customStepBtns}>
              <TouchableOpacity
                onPress={() => {
                  const next = customTargetPoints.map((item, i) =>
                    i === idx
                      ? { ...item, db: Math.max(-12, Number((item.db - 0.5).toFixed(1))) }
                      : item,
                  );
                  updateCustomTargetPoints(next);
                  invalidateEqPasses();
                }}
                style={[
                  styles.miniStep,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.miniStepText, { color: colors.text }]}>-</Text>
              </TouchableOpacity>
              <Text style={[styles.customPtVal, { color: colors.primary }]}>
                {pt.db > 0 ? `+${pt.db.toFixed(1)}` : pt.db.toFixed(1)} dB
              </Text>
              <TouchableOpacity
                onPress={() => {
                  const next = customTargetPoints.map((item, i) =>
                    i === idx
                      ? { ...item, db: Math.min(15, Number((item.db + 0.5).toFixed(1))) }
                      : item,
                  );
                  updateCustomTargetPoints(next);
                  invalidateEqPasses();
                }}
                style={[
                  styles.miniStep,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.miniStepText, { color: colors.text }]}>+</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}
      </SlideUpSheet>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  stepperBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  stepItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotText: {
    fontFamily: FONTS.bold,
    fontSize: 11,
  },
  stepCaption: {
    fontFamily: FONTS.medium,
    fontSize: 10,
  },
  body: {
    paddingHorizontal: 14,
    paddingBottom: 30,
  },
  stack: {
    gap: 12,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 9,
  },
  cardLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 13.5,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linkText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  checkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 13,
    gap: 12,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    color: '#04120E',
    fontFamily: FONTS.bold,
    fontSize: 14,
  },
  checkTextCol: {
    flex: 1,
  },
  checkTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 13,
  },
  checkSub: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    marginTop: 1,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 8,
  },
  togglePill: {
    flex: 1,
    borderRadius: 11,
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  togglePillText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    textAlign: 'center',
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
  },
  chipText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
  },
  calRow: {
    flexDirection: 'row',
    gap: 8,
  },
  calBtn: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  clearCalBtn: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  calBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 11.5,
  },
  freqPreview: {
    fontFamily: FONTS.regular,
    fontSize: 11,
    lineHeight: 16,
  },
  ctaBtn: {
    borderRadius: 13,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 13.5,
    color: '#04120E',
  },
  secondaryCta: {
    borderRadius: 13,
    borderWidth: 1.4,
    paddingVertical: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryCtaText: {
    fontFamily: FONTS.semiBold,
    fontSize: 13,
  },
  navRow: {
    flexDirection: 'row',
    gap: 10,
  },
  backBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  backBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12.5,
  },
  nextBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 11,
  },
  errText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  measureActionBtn: {
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  measureActionText: {
    fontFamily: FONTS.bold,
    fontSize: 13,
  },
  inlineCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  checkboxSmall: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmarkSmall: {
    color: '#04120E',
    fontFamily: FONTS.bold,
    fontSize: 12,
  },
  inlineCheckText: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  subHeading: {
    fontFamily: FONTS.semiBold,
    fontSize: 11.5,
    marginTop: 4,
  },
  polResultBanner: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  polResultText: {
    fontFamily: FONTS.semiBold,
    fontSize: 11.5,
  },
  distInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  distLabel: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 12.5,
  },
  distInput: {
    width: 82,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontFamily: FONTS.semiBold,
    fontSize: 13,
    textAlign: 'right',
  },
  cmUnit: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    width: 24,
  },
  passHeader: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  passBadgeText: {
    fontFamily: FONTS.bold,
    fontSize: 11.5,
    letterSpacing: 0.3,
  },
  subHintBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 8,
  },
  subHintText: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    lineHeight: 16,
  },
  resweepBtn: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  resweepBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    color: '#090D14',
  },
  eqGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  eqCell: {
    width: '31%',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  eqHzText: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
  },
  eqDbText: {
    fontFamily: FONTS.bold,
    fontSize: 13,
  },
  eqDeltaText: {
    fontFamily: FONTS.regular,
    fontSize: 9.5,
  },
  savedBadge: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  renameInlineRow: {
    flexDirection: 'row',
    gap: 8,
  },
  reportNameBox: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
    fontFamily: FONTS.medium,
    fontSize: 13,
  },
  saveNameBtn: {
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  saveNameBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    color: '#04120E',
  },
  sheetHint: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 10,
  },
  csvInput: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    minHeight: 82,
    fontFamily: FONTS.medium,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  customPtRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  customPtHz: {
    fontFamily: FONTS.medium,
    fontSize: 13,
  },
  customStepBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  miniStep: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniStepText: {
    fontFamily: FONTS.bold,
    fontSize: 16,
  },
  customPtVal: {
    fontFamily: FONTS.bold,
    fontSize: 13,
    width: 64,
    textAlign: 'center',
  },
});
