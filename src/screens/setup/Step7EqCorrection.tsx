import React from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ChartSeries,
  FrequencyResponseChart,
} from '../../components/FrequencyResponseChart';
import {
  ArrowLeftIcon,
  InfoIcon,
  ResetIcon,
  WaveformIcon,
} from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { FONTS } from '../../theme';
import { EqPassRecord, FrequencyCurvePoint } from '../../types';
import {
  EqBandGrid,
  HairlineDivider,
  SetupStickyFooter,
} from './SetupSharedUI';

interface Step7EqCorrectionProps {
  eqPasses: EqPassRecord[];
  verifyAfterCurve: FrequencyCurvePoint[] | null;
  verifyAfterClipped: boolean;
  sweepBusy: boolean;
  sweepError: string | null;
  eqBandCount: number;
  onRunFirstSweep: () => void;
  onReMeasurePass: () => void;
  onRunVerifySweep: () => void;
  onBack: () => void;
  onFinish: () => void;
}

export const Step7EqCorrection: React.FC<Step7EqCorrectionProps> = ({
  eqPasses,
  verifyAfterCurve,
  verifyAfterClipped,
  sweepBusy,
  sweepError,
  eqBandCount,
  onRunFirstSweep,
  onReMeasurePass,
  onRunVerifySweep,
  onBack,
  onFinish,
}) => {
  const { colors } = useApp();

  const hasPasses = eqPasses.length > 0;
  const firstPass = hasPasses ? eqPasses[0] : null;
  const latestPass = hasPasses ? eqPasses[eqPasses.length - 1] : null;

  // Determine whether we are displaying an actual post-EQ acoustic measurement or Pass 1's projection
  const hasActualAfter = Boolean(verifyAfterCurve || eqPasses.length >= 2);
  const afterCurvePoints: FrequencyCurvePoint[] = verifyAfterCurve
    ? verifyAfterCurve
    : eqPasses.length >= 2 && latestPass
    ? latestPass.measuredCurve
    : latestPass
    ? latestPass.projectedAfterCurve
    : [];

  const series: ChartSeries[] =
    firstPass && latestPass
      ? [
          {
            id: 'before',
            label: 'Before',
            color: colors.chartBefore,
            points: firstPass.measuredCurve,
            strokeWidth: 1.9,
          },
          {
            id: 'after',
            label: hasActualAfter ? 'Actual After' : 'Projected After',
            color: colors.chartAfter,
            points: afterCurvePoints,
            strokeWidth: 2.2,
          },
          {
            id: 'target',
            label: 'Target',
            color: colors.chartTarget,
            points: latestPass.targetCurveAligned,
            dashed: true,
            strokeWidth: 1.7,
          },
        ]
      : [];

  const anyClipped = Boolean(latestPass?.clipped || verifyAfterClipped);

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Subwoofer Gain Nudge Banner */}
        {latestPass?.subLevelSuggestion ? (
          <View
            style={[
              styles.nudgeBanner,
              {
                backgroundColor: colors.warningBg,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <InfoIcon size={15} color={colors.primary} />
            <Text style={[styles.nudgeText, { color: colors.primary }]}>
              {latestPass.subLevelSuggestion}
            </Text>
          </View>
        ) : null}

        {/* ADC Clipping Warning */}
        {anyClipped ? (
          <View
            style={[
              styles.errBanner,
              {
                backgroundColor: colors.dangerBg,
                borderColor: colors.danger,
              },
            ]}
          >
            <Text style={[styles.errText, { color: colors.danger }]}>
              Microphone ADC clipping detected during sweep. Lower head unit
              volume 2–3 clicks and re-measure.
            </Text>
          </View>
        ) : null}

        {/* Sweep Error */}
        {sweepError ? (
          <View
            style={[
              styles.errBanner,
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

        {/* Edge-to-Edge Frequency Response Chart */}
        <FrequencyResponseChart
          height={196}
          borderless
          compactXAxis
          series={series}
          rightBadgeText={
            latestPass ? `PASS ${latestPass.passNumber} / 3` : undefined
          }
          emptyMessage={
            sweepBusy
              ? 'Playing 20 Hz – 20 kHz exponential sweep & deconvolving cabin response...'
              : 'Position mic at driver ear height and run sweep'
          }
        />

        <HairlineDivider spacing={12} />

        {!hasPasses ? (
          /* Initial Pre-Sweep State (Zero fake curves or fabricated EQ values) */
          <View style={styles.preSweepBox}>
            <Text style={[styles.preSweepTitle, { color: colors.text }]}>
              Ready for Acoustic Sweep ({eqBandCount}-Band EQ)
            </Text>
            <Text style={[styles.preSweepBody, { color: colors.textMuted }]}>
              Confirm doors and windows are closed and Head Unit Fader/Balance
              is centered. Tap Run Frequency Sweep below to measure your cabin
              and compute exact head-unit EQ cuts and boosts.
            </Text>
          </View>
        ) : latestPass ? (
          /* Post-Sweep State: Complete Head-Unit EQ Band Grid (All bands visible, never truncated) */
          <>
            <View style={styles.eqHeaderRow}>
              <Text style={[styles.microHeader, { color: colors.textMuted }]}>
                RECOMMENDED HEAD UNIT EQ
              </Text>
              <Text style={[styles.bandCountLabel, { color: colors.textMuted }]}>
                {latestPass.cumulativeBands.length}-Band
              </Text>
            </View>

            <EqBandGrid bands={latestPass.cumulativeBands} variant="cards" />

            <Text style={[styles.passHintText, { color: colors.textMuted }]}>
              {latestPass.passNumber < 3
                ? `Enter these ${latestPass.cumulativeBands.length} values on your head unit, then tap Re-Measure for Pass ${
                    latestPass.passNumber + 1
                  } verification & fine-tuning, or tap Finish.`
                : verifyAfterCurve
                ? 'Pass 3 verified with actual post-EQ cabin measurement. Tap Finish to save report.'
                : 'Final Pass 3 computed. Apply values on head unit and tap Re-Measure to verify Actual After, or tap Finish.'}
            </Text>

            <TouchableOpacity
              onPress={onBack}
              disabled={sweepBusy}
              style={styles.backToTaLink}
            >
              <ArrowLeftIcon size={13} color={colors.textMuted} />
              <Text
                style={[styles.backToTaText, { color: colors.textMuted }]}
              >
                Back to Cabin Timing Review
              </Text>
            </TouchableOpacity>
          </>
        ) : null}
      </ScrollView>

      {!hasPasses ? (
        <SetupStickyFooter
          onBack={onBack}
          backDisabled={sweepBusy}
          onPrimary={onRunFirstSweep}
          primaryLabel="Run Frequency Sweep"
          primaryLoading={sweepBusy}
          primaryIcon="custom"
          customPrimaryIcon={
            <WaveformIcon size={16} color={colors.onPrimary} />
          }
        />
      ) : (
        <SetupStickyFooter
          onBack={
            latestPass && latestPass.passNumber < 3
              ? onReMeasurePass
              : onRunVerifySweep
          }
          backLabel={sweepBusy ? 'Measuring...' : 'Re-Measure'}
          backIcon={
            sweepBusy ? (
              <ActivityIndicator size="small" color={colors.text} />
            ) : (
              <ResetIcon size={14} color={colors.text} />
            )
          }
          backDisabled={sweepBusy}
          onPrimary={onFinish}
          primaryLabel="Finish"
          primaryDisabled={sweepBusy}
          primaryIcon="check"
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 20,
  },
  nudgeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginBottom: 8,
    gap: 8,
  },
  nudgeText: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    lineHeight: 16,
  },
  errBanner: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  errText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    lineHeight: 16,
  },
  preSweepBox: {
    paddingVertical: 14,
  },
  preSweepTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 14.5,
    marginBottom: 6,
  },
  preSweepBody: {
    fontFamily: FONTS.regular,
    fontSize: 12.5,
    lineHeight: 19,
  },
  eqHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  bandCountLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  passHintText: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    lineHeight: 17,
    marginTop: 12,
  },
  backToTaLink: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  backToTaText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
  },
});
