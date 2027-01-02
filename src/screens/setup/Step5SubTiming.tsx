import React from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { BluetoothNoticeBanner } from '../../components/BluetoothNoticeBanner';
import { FaderGraphic } from '../../components/FaderGraphic';
import {
  CheckCircleIcon,
  PlayCircleIcon,
  WaveformIcon,
} from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { formatDistanceFromCm } from '../../services/storage';
import { FONTS } from '../../theme';
import {
  ChannelTimingMeasurement,
  PolarityCheckResult,
} from '../../types';
import {
  HairlineDivider,
  SetupStickyFooter,
  TactileCheckboxRow,
} from './SetupSharedUI';

interface Step5SubTimingProps {
  subMeasurement?: ChannelTimingMeasurement;
  hasMeasuredSub: boolean;
  subXoConfirmed: boolean;
  onToggleSubXoConfirmed: () => void;
  spl0Deg: number | null;
  spl180Deg: number | null;
  polarityResult: PolarityCheckResult | null;
  taBusy: boolean;
  taError: string | null;
  onMeasureSubDelay: () => void;
  onMeasurePolarity: (phase: 0 | 180) => void;
  onOpenManualMode: () => void;
  onBack: () => void;
  onContinue: () => void;
}

export const Step5SubTiming: React.FC<Step5SubTimingProps> = ({
  subMeasurement,
  hasMeasuredSub,
  subXoConfirmed,
  onToggleSubXoConfirmed,
  spl0Deg,
  spl180Deg,
  polarityResult,
  taBusy,
  taError,
  onMeasureSubDelay,
  onMeasurePolarity,
  onOpenManualMode,
  onBack,
  onContinue,
}) => {
  const { colors, preferences } = useApp();
  const unit = preferences.distanceUnit;

  const renderPhaseCard = (phase: 0 | 180) => {
    const valDb = phase === 0 ? spl0Deg : spl180Deg;
    const isWinner =
      polarityResult !== null && polarityResult.recommendedPhase === phase;
    const label = phase === 0 ? '0° NORMAL' : '180° INVERTED';

    return (
      <TouchableOpacity
        key={`pol-${phase}`}
        onPress={() => onMeasurePolarity(phase)}
        disabled={taBusy || !subXoConfirmed}
        activeOpacity={0.8}
        style={[
          styles.phaseCard,
          {
            backgroundColor: isWinner ? colors.emeraldMuted : colors.surface,
            borderColor: isWinner ? colors.emerald : colors.borderStrong,
            opacity: subXoConfirmed ? 1 : 0.45,
          },
        ]}
      >
        <View style={styles.phaseTopRow}>
          <Text
            style={[
              styles.phaseTitle,
              { color: isWinner ? colors.emerald : colors.textMuted },
            ]}
          >
            {label}
          </Text>
          {isWinner ? (
            <CheckCircleIcon size={15} color={colors.emerald} />
          ) : (
            <PlayCircleIcon size={15} color={colors.textMuted} />
          )}
        </View>

        <Text
          style={[
            styles.phaseSplText,
            { color: valDb !== null ? colors.text : colors.textMuted },
          ]}
        >
          {valDb !== null ? `${valDb.toFixed(1)} dB` : '-- dB'}
        </Text>

        {isWinner ? (
          <View
            style={[
              styles.recPill,
              { backgroundColor: 'rgba(34, 197, 94, 0.22)' },
            ]}
          >
            <Text style={[styles.recPillText, { color: colors.emerald }]}>
              RECOMMENDED
            </Text>
          </View>
        ) : (
          <Text style={[styles.tapHint, { color: colors.textMuted }]}>
            {valDb !== null ? 'Tap to re-measure' : 'Tap to measure'}
          </Text>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.bannerWrap}>
          <BluetoothNoticeBanner
            onManualDistancePress={onOpenManualMode}
            manualActive={false}
          />
        </View>

        {taError ? (
          <View
            style={[
              styles.errBox,
              { backgroundColor: colors.dangerBg, borderColor: colors.danger },
            ]}
          >
            <Text style={[styles.errText, { color: colors.danger }]}>
              {taError}
            </Text>
          </View>
        ) : null}

        <FaderGraphic
          position="center"
          variant="sub_compact"
          title="SUBWOOFER ALIGNMENT"
          caption="Return fader to Center. Uses 50–80 Hz tone."
        />

        <View style={{ marginTop: 10 }}>
          <TactileCheckboxRow
            checked={subXoConfirmed}
            onToggle={onToggleSubXoConfirmed}
            label="Subwoofer enabled with HPF on doors & LPF on sub"
          />
        </View>

        <TouchableOpacity
          onPress={onMeasureSubDelay}
          disabled={taBusy || !subXoConfirmed}
          activeOpacity={0.85}
          style={[
            styles.measureCta,
            {
              backgroundColor: subXoConfirmed
                ? colors.primary
                : colors.surfaceElevated,
              opacity: taBusy ? 0.7 : 1,
            },
          ]}
        >
          {taBusy ? (
            <ActivityIndicator
              color={subXoConfirmed ? colors.onPrimary : colors.textMuted}
              size="small"
            />
          ) : (
            <>
              <WaveformIcon
                size={17}
                color={subXoConfirmed ? colors.onPrimary : colors.textMuted}
              />
              <Text
                style={[
                  styles.measureCtaText,
                  {
                    color: subXoConfirmed ? colors.onPrimary : colors.textMuted,
                  },
                ]}
              >
                {hasMeasuredSub
                  ? 'Re-measure Subwoofer (50–80 Hz)'
                  : 'Measure Subwoofer (50–80 Hz)'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        <HairlineDivider spacing={16} />

        {/* Subwoofer Delay Telemetry */}
        <View style={styles.subDelayRow}>
          <View style={styles.subLabelCluster}>
            <Text style={[styles.microHeader, { color: colors.textMuted }]}>
              SUBWOOFER DELAY
            </Text>
            {subMeasurement && subMeasurement.delayToAddMs <= 0.005 ? (
              <View
                style={[
                  styles.refBadge,
                  { backgroundColor: colors.emeraldMuted },
                ]}
              >
                <Text style={[styles.refBadgeText, { color: colors.emerald }]}>
                  REF (FARTHEST)
                </Text>
              </View>
            ) : null}
          </View>
          <View style={styles.subDelayRight}>
            <Text
              style={[
                styles.subDelayMs,
                { color: subMeasurement ? colors.text : colors.textMuted },
              ]}
            >
              {subMeasurement
                ? `${subMeasurement.delayToAddMs.toFixed(2)} ms`
                : '-- ms'}
            </Text>
            <Text
              style={[
                styles.subDelayDist,
                {
                  color: subMeasurement
                    ? colors.accentBlue
                    : colors.textMuted,
                },
              ]}
            >
              {subMeasurement
                ? formatDistanceFromCm(subMeasurement.delayToAddCm, unit, 1)
                : `-- ${unit}`}
            </Text>
          </View>
        </View>

        <HairlineDivider spacing={16} />

        {/* Optional 0° / 180° Polarity Check */}
        <View style={styles.polHeaderRow}>
          <Text style={[styles.microHeader, { color: colors.textMuted }]}>
            POLARITY CHECK (OPTIONAL)
          </Text>
          {polarityResult ? (
            <View
              style={[
                styles.gainBadge,
                { backgroundColor: colors.emeraldMuted },
              ]}
            >
              <Text style={[styles.gainBadgeText, { color: colors.emerald }]}>
                +{polarityResult.gainDifferenceDb.toFixed(1)} DB GAIN
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.phaseGrid}>
          {renderPhaseCard(0)}
          {renderPhaseCard(180)}
        </View>
      </ScrollView>

      <SetupStickyFooter
        onBack={onBack}
        backDisabled={taBusy}
        onPrimary={onContinue}
        primaryLabel="Continue"
        primaryDisabled={!hasMeasuredSub || taBusy}
        primaryIcon="arrow"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 24,
  },
  bannerWrap: {
    marginBottom: 8,
  },
  errBox: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  errText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    lineHeight: 17,
  },
  measureCta: {
    minHeight: 50,
    borderRadius: 25,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  measureCtaText: {
    fontFamily: FONTS.bold,
    fontSize: 14,
  },
  subDelayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  subLabelCluster: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  refBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  refBadgeText: {
    fontFamily: FONTS.bold,
    fontSize: 8.5,
    letterSpacing: 0.5,
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  subDelayRight: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  subDelayMs: {
    fontFamily: FONTS.bold,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  subDelayDist: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  polHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  gainBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 10,
  },
  gainBadgeText: {
    fontFamily: FONTS.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  phaseGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  phaseCard: {
    flex: 1,
    minHeight: 112,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    justifyContent: 'space-between',
  },
  phaseTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  phaseTitle: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  phaseSplText: {
    fontFamily: FONTS.bold,
    fontSize: 22,
    marginVertical: 6,
    fontVariant: ['tabular-nums'],
  },
  tapHint: {
    fontFamily: FONTS.regular,
    fontSize: 11,
  },
  recPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  recPillText: {
    fontFamily: FONTS.bold,
    fontSize: 9,
    letterSpacing: 0.7,
  },
});
