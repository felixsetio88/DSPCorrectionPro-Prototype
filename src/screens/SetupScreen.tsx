import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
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
import { unitValueToCm } from '../services/storage';
import { FONTS } from '../theme';
import {
  EqPassRecord,
  EqPresetId,
  PolarityCheckResult,
  SpeakerChannelId,
  TargetCurveId,
  TuningReport,
} from '../types';
import { ManualDistanceView } from './setup/ManualDistanceView';
import { SetupProgressHeader } from './setup/SetupSharedUI';
import { Step1PreCheck } from './setup/Step1PreCheck';
import { Step2CrossoverLevel } from './setup/Step2CrossoverLevel';
import { Step3FrontTiming } from './setup/Step3FrontTiming';
import { Step4RearTiming } from './setup/Step4RearTiming';
import { Step5SubTiming } from './setup/Step5SubTiming';
import { Step6CabinReview } from './setup/Step6CabinReview';
import { Step7EqCorrection } from './setup/Step7EqCorrection';
import { Step8FinalReport } from './setup/Step8FinalReport';
import {
  getSetupStepSequence,
  isTimingCaptureStep,
  SetupStepId,
} from './setup/types';

const SETUP_LEVEL_OWNER = 'setup-level';

export const SetupScreen: React.FC = () => {
  const {
    colors,
    preferences,
    micPermissionGranted,
    requestMicPermission,
    routeInfo,
    activeMicCalibration,
    customTargetPoints,
    saveToHistory,
    renameHistory,
  } = useApp();
  const isFocused = useIsFocused();

  // Dynamic 8-step (with Sub) or 7-step (no Sub) wizard cursor
  const [stepId, setStepId] = useState<SetupStepId>('precheck');

  // Step 1 State
  const [confirmedFlatDsp, setConfirmedFlatDsp] = useState(false);
  const [hasSubwoofer, setHasSubwoofer] = useState(true);
  const [targetCurveId, setTargetCurveId] = useState<TargetCurveId>('harman');
  const [eqPresetId, setEqPresetId] = useState<EqPresetId>('13');
  const [eqFreqsHz, setEqFreqsHz] = useState<number[]>(() =>
    getDefaultEqFrequencies('13'),
  );

  // Step 2 State (Pink Noise Level Check)
  const [levelCheckRunning, setLevelCheckRunning] = useState(false);
  const [levelSplDb, setLevelSplDb] = useState(0);
  const [levelClipping, setLevelClipping] = useState(false);
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const levelSplProcRef = useRef(new SplRealtimeProcessor(48000, 'C', 'fast'));
  const levelSubRef = useRef<{ remove: () => void } | null>(null);
  const levelErrSubRef = useRef<{ remove: () => void } | null>(null);
  const levelOwnedRef = useRef(false);
  const activeMicCalRef = useRef(activeMicCalibration);
  activeMicCalRef.current = activeMicCalibration;

  // Steps 3–6 State (Time Alignment & Manual Distance Fallback)
  const [rearEnabled, setRearEnabled] = useState(true);
  const [manualDistanceMode, setManualDistanceMode] = useState(false);
  const [editingManualInTiming, setEditingManualInTiming] = useState(false);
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
  // Strictly empty strings — ZERO hardcoded/placeholder distances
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
  const [taBusy, setTaBusy] = useState(false);
  const [taError, setTaError] = useState<string | null>(null);

  // Step 7 State (Up to 3 EQ Passes)
  const [eqPasses, setEqPasses] = useState<EqPassRecord[]>([]);
  const [verifyAfterCurve, setVerifyAfterCurve] = useState<
    EqPassRecord['measuredCurve'] | null
  >(null);
  const [verifyAfterClipped, setVerifyAfterClipped] = useState(false);
  const [sweepBusy, setSweepBusy] = useState(false);
  const [sweepError, setSweepError] = useState<string | null>(null);

  // Step 8 State (Final Report & PDF)
  const [completedReport, setCompletedReport] = useState<TuningReport | null>(
    null,
  );
  const [reportNameInput, setReportNameInput] = useState('');
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);
  const pdfTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (pdfTimerRef.current) clearTimeout(pdfTimerRef.current);
    };
  }, []);

  const stepSequence = useMemo(
    () => getSetupStepSequence(hasSubwoofer),
    [hasSubwoofer],
  );

  // Ensure stepId stays valid if subwoofer is toggled off
  useEffect(() => {
    if (!hasSubwoofer && stepId === 'ta_sub') {
      setStepId('ta_review');
    }
  }, [hasSubwoofer, stepId]);

  const currentStepIndex = Math.max(
    0,
    stepSequence.findIndex(s => s.id === stepId),
  );
  const currentStepMeta = stepSequence[currentStepIndex] ?? stepSequence[0];
  const stepNumber = currentStepIndex + 1;
  const totalSteps = stepSequence.length;

  const invalidateEqPasses = useCallback(() => {
    setEqPasses([]);
    setVerifyAfterCurve(null);
    setVerifyAfterClipped(false);
    setCompletedReport(null);
    setSweepError(null);
  }, []);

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

  const handleChangeTargetCurve = (id: TargetCurveId) => {
    if (id === targetCurveId) return;
    setTargetCurveId(id);
    invalidateEqPasses();
  };

  const handleChangeEqPreset = (preset: EqPresetId) => {
    setEqPresetId(preset);
    setEqFreqsHz(getDefaultEqFrequencies(preset));
    invalidateEqPasses();
  };

  const handleApplyCustomEqFreqs = (freqs: number[]) => {
    setEqPresetId('custom');
    setEqFreqsHz(freqs);
    invalidateEqPasses();
  };

  const crossover = useMemo(
    () => computeRecommendedCrossovers(hasSubwoofer),
    [hasSubwoofer],
  );

  const computedTaChannels = useMemo(() => {
    const tempC = preferences.ambientTempC;
    const distUnit = preferences.distanceUnit;

    if (manualDistanceMode) {
      const parsePositiveToCm = (raw: string): number | undefined => {
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        const val = Number(trimmed);
        if (!Number.isFinite(val) || val <= 0) return undefined;
        return unitValueToCm(val, distUnit);
      };

      const parsedCm: Partial<Record<SpeakerChannelId, number>> = {};
      const fl = parsePositiveToCm(manualCmInputs.FL);
      const fr = parsePositiveToCm(manualCmInputs.FR);
      if (fl !== undefined) parsedCm.FL = fl;
      if (fr !== undefined) parsedCm.FR = fr;

      if (rearEnabled) {
        const rl = parsePositiveToCm(manualCmInputs.RL);
        const rr = parsePositiveToCm(manualCmInputs.RR);
        if (rl !== undefined) parsedCm.RL = rl;
        if (rr !== undefined) parsedCm.RR = rr;
      }
      if (hasSubwoofer) {
        const sub = parsePositiveToCm(manualCmInputs.SUB);
        if (sub !== undefined) parsedCm.SUB = sub;
      }
      return computeDelaysFromManualDistancesCm(parsedCm, tempC);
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
    return computeRelativeSpeakerDelays(filtered, tempC);
  }, [
    manualDistanceMode,
    manualCmInputs,
    rawArrivals,
    rearEnabled,
    hasSubwoofer,
    preferences.ambientTempC,
    preferences.distanceUnit,
  ]);

  const isTimeAlignmentComplete = useMemo(() => {
    const hasFront = Boolean(computedTaChannels.FL && computedTaChannels.FR);
    const hasRear =
      !rearEnabled || Boolean(computedTaChannels.RL && computedTaChannels.RR);
    const hasSub = !hasSubwoofer || Boolean(computedTaChannels.SUB);
    return hasFront && hasRear && hasSub;
  }, [computedTaChannels, rearEnabled, hasSubwoofer]);

  // --- Continuous Timing Session Lifecycle across Steps 3, 4, and 5 ---
  useEffect(() => {
    const shouldKeepSession =
      isFocused &&
      isTimingCaptureStep(stepId) &&
      !manualDistanceMode &&
      !editingManualInTiming;

    if (shouldKeepSession) {
      if (DSPAudioEngine.isAvailable() && micPermissionGranted) {
        DSPAudioEngine.startTimingSession().catch(() => undefined);
      }
    } else {
      DSPAudioEngine.stopTimingSession().catch(() => undefined);
    }
  }, [
    isFocused,
    stepId,
    manualDistanceMode,
    editingManualInTiming,
    micPermissionGranted,
  ]);

  useEffect(() => {
    return () => {
      DSPAudioEngine.stopTimingSession().catch(() => undefined);
    };
  }, []);

  // --- Step 2 Pink-Noise Level Check (Owner-Scoped: 'setup-level') ---
  const stopPinkNoiseLevelCheck = useCallback(async () => {
    levelSubRef.current?.remove();
    levelSubRef.current = null;
    levelErrSubRef.current?.remove();
    levelErrSubRef.current = null;
    setLevelCheckRunning(false);

    if (!levelOwnedRef.current) return;
    levelOwnedRef.current = false;
    await DSPAudioEngine.stopSignalGenerator(SETUP_LEVEL_OWNER);
    await DSPAudioEngine.stopLiveCapture(SETUP_LEVEL_OWNER);
  }, []);

  useEffect(() => {
    if (!isFocused || stepId !== 'crossover_level') {
      stopPinkNoiseLevelCheck();
    }
    return () => {
      stopPinkNoiseLevelCheck();
    };
  }, [isFocused, stepId, stopPinkNoiseLevelCheck]);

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
        'Microphone permission denied. Enable microphone access in OS Settings to check level.',
      );
      return;
    }

    try {
      levelOwnedRef.current = true;
      const cap = await DSPAudioEngine.startLiveCapture(
        2048,
        SETUP_LEVEL_OWNER,
      );
      levelSplProcRef.current.configure(cap.sampleRate, 'C', 'fast');
      levelSplProcRef.current.resetStats();

      await DSPAudioEngine.startSignalGenerator(
        {
          type: 'pink',
          frequencyHz: 1000,
          volume: 0.65,
          channel: 'stereo',
        },
        SETUP_LEVEL_OWNER,
      );

      levelSubRef.current = DSPAudioEngine.onAudioFrame(ev => {
        const pcm = decodeBase64ToFloat32(ev.pcmBase64);
        const liveCal = activeMicCalRef.current;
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

  // Query live hardware sample rate before synthesizing stimuli
  const resolveLiveHardwareSampleRate = async (): Promise<number> => {
    try {
      const info = await DSPAudioEngine.getAudioRouteInfo();
      if (info?.sampleRate && info.sampleRate > 0) {
        return info.sampleRate;
      }
    } catch {}
    return routeInfo?.sampleRate ?? 48000;
  };

  // --- Steps 3, 4, 5 Acoustic Time Alignment Runners ---
  const measureFrontOrRearPair = async (pair: 'front' | 'rear') => {
    setTaError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setTaError(
        'Microphone permission is required for time-alignment capture.',
      );
      return;
    }

    if (pair === 'rear' && !rearEnabled) {
      setRearEnabled(true);
    }

    const chLeft: SpeakerChannelId = pair === 'front' ? 'FL' : 'RL';
    const chRight: SpeakerChannelId = pair === 'front' ? 'FR' : 'RR';
    setTaBusy(true);

    try {
      await DSPAudioEngine.startTimingSession();
      const sr = await resolveLiveHardwareSampleRate();
      const stim = generateHighFreqTimingPairStimulus(sr);

      const rawRes = await DSPAudioEngine.runTimingMeasurementInSession(
        {
          stimulusLeftBase64: encodeFloat32ToBase64(stim.left),
          stimulusRightBase64: encodeFloat32ToBase64(stim.right),
          sampleRate: sr,
          preRollMs: 240,
          postRollMs: 360,
          preserveSessionLatency: true,
        },
        { preserveSessionLatency: true },
      );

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
        setTaError(
          analysis.reason ?? 'Failed to detect speaker timing chirp.',
        );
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

    setTaBusy(true);
    try {
      await DSPAudioEngine.startTimingSession();
      const sr = await resolveLiveHardwareSampleRate();
      const stim = generateSubwooferTimingStimulus(sr);

      const rawRes = await DSPAudioEngine.runTimingMeasurementInSession(
        {
          stimulusLeftBase64: encodeFloat32ToBase64(stim.left),
          stimulusRightBase64: encodeFloat32ToBase64(stim.right),
          sampleRate: sr,
          preRollMs: 240,
          postRollMs: 420,
          preserveSessionLatency: true,
        },
        { preserveSessionLatency: true },
      );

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
        setTaError(
          analysis.reason ?? 'Subwoofer 50–80 Hz tone not detected.',
        );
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
    try {
      const sr = await resolveLiveHardwareSampleRate();
      const { monoBurst, lowHz, highHz } = generatePolarityCrossoverStimulus(
        sr,
        crossover.frontRearHpfHz,
      );
      const burstB64 = encodeFloat32ToBase64(monoBurst);

      const rawRes = await DSPAudioEngine.runTimingMeasurementInSession(
        {
          stimulusLeftBase64: burstB64,
          stimulusRightBase64: burstB64,
          sampleRate: sr,
          preRollMs: 240,
          postRollMs: 300,
          preserveSessionLatency: true,
        },
        { preserveSessionLatency: true },
      );

      const recorded = decodeBase64ToFloat32(rawRes.recordedBase64);
      const liveCal = activeMicCalRef.current;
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
      setTaBusy(false);
    }
  };

  // --- Step 7 Sweep & Multi-Pass EQ Runner ---
  const runEqSweepPass = async () => {
    setSweepError(null);
    const permitted =
      micPermissionGranted === true ? true : await requestMicPermission();
    if (!permitted) {
      setSweepError(
        'Microphone permission is required to run frequency sweep.',
      );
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

      const liveCal = activeMicCalRef.current;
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

      const prevPass =
        eqPasses.length > 0 ? eqPasses[eqPasses.length - 1] : undefined;
      const passNumber = eqPasses.length + 1;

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
            eqPasses.length > 0 ? eqPasses[0].referenceLevelDb : undefined,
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
      setEqPasses([...eqPasses, newPass]);
    } catch (err: any) {
      setSweepError(err?.message ?? 'Sweep measurement failed.');
    } finally {
      setSweepBusy(false);
    }
  };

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
          : generateExponentialSineSweep(
              rawRes.sampleRate,
              3.0,
              20,
              20000,
              0.82,
            );
      const liveCal = activeMicCalRef.current;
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

  // --- Step 8 Finalize & Save Report ---
  const finalizeAndGenerateReport = async () => {
    if (eqPasses.length === 0) return;

    const firstPass = eqPasses[0];
    const lastPass = eqPasses[eqPasses.length - 1];
    const targetMeta =
      TARGET_CURVE_OPTIONS.find(t => t.id === targetCurveId) ??
      TARGET_CURVE_OPTIONS[0];

    const hasActualAfter = Boolean(verifyAfterCurve || eqPasses.length >= 2);
    const actualOrProjectedAfter = verifyAfterCurve
      ? verifyAfterCurve
      : eqPasses.length >= 2
      ? lastPass.measuredCurve
      : lastPass.projectedAfterCurve;

    const now = new Date();
    const defaultName = `Car DSP Tune — ${targetMeta.shortLabel}`;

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
        temperatureC: preferences.ambientTempC,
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
    setStepId('report');
  };

  const handleCommitReportName = async () => {
    if (!completedReport) return;
    const trimmed = reportNameInput.trim();
    if (!trimmed || trimmed === completedReport.name) return;
    const updated = { ...completedReport, name: trimmed };
    setCompletedReport(updated);
    await renameHistory(completedReport.id, trimmed);
  };

  const handleExportPdf = async (mode: 'save' | 'share') => {
    if (!completedReport) return;
    const finalName = reportNameInput.trim() || completedReport.name;
    const activeReport: TuningReport =
      finalName !== completedReport.name
        ? { ...completedReport, name: finalName }
        : completedReport;

    if (finalName !== completedReport.name) {
      setCompletedReport(activeReport);
      await renameHistory(activeReport.id, finalName);
    }

    try {
      const { pdfBase64 } = generateTuningReportPdfBase64(activeReport);
      const res = await DSPAudioEngine.exportPdfFile({
        fileName: `${activeReport.name}.pdf`,
        pdfBase64,
        mode,
      });
      setPdfFeedback(
        mode === 'share'
          ? 'Opened native PDF Share sheet'
          : `Saved PDF: ${res.savedPath}`,
      );
      if (pdfTimerRef.current) clearTimeout(pdfTimerRef.current);
      pdfTimerRef.current = setTimeout(() => setPdfFeedback(null), 3500);
    } catch (err: any) {
      Alert.alert(
        'PDF Export',
        err?.message ?? 'Failed to export PDF report.',
      );
    }
  };

  const resetWizardForNewTune = () => {
    DSPAudioEngine.stopTimingSession().catch(() => undefined);
    setConfirmedFlatDsp(false);
    setRawArrivals({});
    setManualDistanceMode(false);
    setEditingManualInTiming(false);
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
    setTaError(null);
    setSweepError(null);
    setStepId('precheck');
  };

  // --- Navigation Helpers ---
  const goNextStep = () => {
    if (currentStepIndex < stepSequence.length - 1) {
      setStepId(stepSequence[currentStepIndex + 1].id);
    }
  };

  const goPrevStep = () => {
    if (stepId === 'ta_review' && manualDistanceMode) {
      setEditingManualInTiming(true);
      setStepId('ta_front');
      return;
    }
    if (currentStepIndex > 0) {
      setStepId(stepSequence[currentStepIndex - 1].id);
    }
  };

  const handleOpenManualDistanceMode = () => {
    DSPAudioEngine.stopTimingSession().catch(() => undefined);
    setManualDistanceMode(true);
    setEditingManualInTiming(true);
    setFaderResetConfirmed(false);
    invalidateEqPasses();
  };

  const handleSwitchBackToAcoustic = () => {
    setManualDistanceMode(false);
    setEditingManualInTiming(false);
    setFaderResetConfirmed(false);
    invalidateEqPasses();
  };

  const showManualDistanceScreen =
    isTimingCaptureStep(stepId) &&
    (manualDistanceMode || editingManualInTiming);

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      {stepId === 'report' ? (
        <TopHeader
          title="Final Report"
          rightAction={
            <View
              style={[
                styles.savedPill,
                {
                  backgroundColor: colors.emeraldMuted,
                  borderColor: colors.emerald,
                },
              ]}
            >
              <View
                style={[styles.savedDot, { backgroundColor: colors.emerald }]}
              />
              <Text style={[styles.savedText, { color: colors.emerald }]}>
                SAVED
              </Text>
            </View>
          }
        />
      ) : (
        <TopHeader title="Easy Auto Setup" />
      )}

      <SetupProgressHeader
        stepNumber={stepNumber}
        totalSteps={totalSteps}
        shortTitle={
          showManualDistanceScreen
            ? 'MANUAL SPEAKER DISTANCES'
            : currentStepMeta.shortTitle
        }
        isComplete={stepId === 'report'}
      />

      {showManualDistanceScreen ? (
        <ManualDistanceView
          manualInputs={manualCmInputs}
          onChangeManualInput={(ch, txt) => {
            setManualCmInputs(p => ({ ...p, [ch]: txt }));
            setFaderResetConfirmed(false);
            invalidateEqPasses();
          }}
          rearEnabled={rearEnabled}
          onToggleRearEnabled={enabled => {
            setRearEnabled(enabled);
            setFaderResetConfirmed(false);
            invalidateEqPasses();
          }}
          hasSubwoofer={hasSubwoofer}
          computedChannels={computedTaChannels}
          isComplete={isTimeAlignmentComplete}
          onSwitchToAcoustic={handleSwitchBackToAcoustic}
          onBack={() => setStepId('crossover_level')}
          onJumpToCabinReview={() => {
            setEditingManualInTiming(false);
            setStepId('ta_review');
          }}
        />
      ) : stepId === 'precheck' ? (
        <Step1PreCheck
          hasSubwoofer={hasSubwoofer}
          onChangeHasSubwoofer={handleSetHasSubwoofer}
          targetCurveId={targetCurveId}
          onChangeTargetCurve={handleChangeTargetCurve}
          eqPresetId={eqPresetId}
          eqFreqsHz={eqFreqsHz}
          onChangeEqPreset={handleChangeEqPreset}
          onApplyCustomEqFreqs={handleApplyCustomEqFreqs}
          confirmedFlatDsp={confirmedFlatDsp}
          onToggleConfirmedFlatDsp={() => setConfirmedFlatDsp(c => !c)}
          onContinue={goNextStep}
        />
      ) : stepId === 'crossover_level' ? (
        <Step2CrossoverLevel
          crossover={crossover}
          levelSplDb={levelSplDb}
          levelClipping={levelClipping}
          levelCheckRunning={levelCheckRunning}
          step2Error={step2Error}
          onTogglePinkNoise={togglePinkNoiseLevelCheck}
          onBack={goPrevStep}
          onContinue={async () => {
            await stopPinkNoiseLevelCheck();
            if (manualDistanceMode) {
              setEditingManualInTiming(true);
            }
            goNextStep();
          }}
        />
      ) : stepId === 'ta_front' ? (
        <Step3FrontTiming
          flMeasurement={computedTaChannels.FL}
          frMeasurement={computedTaChannels.FR}
          hasMeasuredFront={Boolean(rawArrivals.FL && rawArrivals.FR)}
          taBusy={taBusy}
          taError={taError}
          onMeasureFront={() => measureFrontOrRearPair('front')}
          onOpenManualMode={handleOpenManualDistanceMode}
          onBack={goPrevStep}
          onContinue={goNextStep}
        />
      ) : stepId === 'ta_rear' ? (
        <Step4RearTiming
          rlMeasurement={computedTaChannels.RL}
          rrMeasurement={computedTaChannels.RR}
          hasMeasuredRear={Boolean(rawArrivals.RL && rawArrivals.RR)}
          rearEnabled={rearEnabled}
          taBusy={taBusy}
          taError={taError}
          onMeasureRear={() => measureFrontOrRearPair('rear')}
          onSkipRear={() => {
            setRearEnabled(false);
            setFaderResetConfirmed(false);
            invalidateEqPasses();
            goNextStep();
          }}
          onOpenManualMode={handleOpenManualDistanceMode}
          onBack={goPrevStep}
          onContinue={goNextStep}
        />
      ) : stepId === 'ta_sub' ? (
        <Step5SubTiming
          subMeasurement={computedTaChannels.SUB}
          hasMeasuredSub={Boolean(rawArrivals.SUB)}
          subXoConfirmed={subXoConfirmed}
          onToggleSubXoConfirmed={() => setSubXoConfirmed(c => !c)}
          spl0Deg={spl0Deg}
          spl180Deg={spl180Deg}
          polarityResult={polarityResult}
          taBusy={taBusy}
          taError={taError}
          onMeasureSubDelay={measureSubwooferDelay}
          onMeasurePolarity={measurePolarityPhase}
          onOpenManualMode={handleOpenManualDistanceMode}
          onBack={goPrevStep}
          onContinue={goNextStep}
        />
      ) : stepId === 'ta_review' ? (
        <Step6CabinReview
          channels={computedTaChannels}
          hasSubwoofer={hasSubwoofer}
          rearEnabled={rearEnabled}
          polarityResult={polarityResult}
          manualDistanceMode={manualDistanceMode}
          onEditManualDistances={() => {
            setEditingManualInTiming(true);
            setStepId('ta_front');
          }}
          faderResetConfirmed={faderResetConfirmed}
          onToggleFaderResetConfirmed={() => setFaderResetConfirmed(c => !c)}
          isComplete={isTimeAlignmentComplete}
          onBack={goPrevStep}
          onContinue={goNextStep}
        />
      ) : stepId === 'eq' ? (
        <Step7EqCorrection
          eqPasses={eqPasses}
          verifyAfterCurve={verifyAfterCurve}
          verifyAfterClipped={verifyAfterClipped}
          sweepBusy={sweepBusy}
          sweepError={sweepError}
          eqBandCount={eqFreqsHz.length}
          onRunFirstSweep={runEqSweepPass}
          onReMeasurePass={runEqSweepPass}
          onRunVerifySweep={runFinalVerificationOnlySweep}
          onBack={goPrevStep}
          onFinish={finalizeAndGenerateReport}
        />
      ) : completedReport ? (
        <Step8FinalReport
          report={completedReport}
          reportNameInput={reportNameInput}
          onChangeReportName={setReportNameInput}
          onCommitReportName={handleCommitReportName}
          pdfFeedback={pdfFeedback}
          onDownloadPdf={() => handleExportPdf('save')}
          onSharePdf={() => handleExportPdf('share')}
          onFinishNewSetup={resetWizardForNewTune}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  savedPill: {
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  savedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  savedText: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
});
