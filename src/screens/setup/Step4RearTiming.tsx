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
import { WaveformIcon } from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { formatDistanceFromCm } from '../../services/storage';
import { FONTS } from '../../theme';
import { ChannelTimingMeasurement } from '../../types';
import { HairlineDivider, SetupStickyFooter } from './SetupSharedUI';

interface Step4RearTimingProps {
  rlMeasurement?: ChannelTimingMeasurement;
  rrMeasurement?: ChannelTimingMeasurement;
  hasMeasuredRear: boolean;
  rearEnabled: boolean;
  taBusy: boolean;
  taError: string | null;
  onMeasureRear: () => void;
  onSkipRear: () => void;
  onOpenManualMode: () => void;
  onBack: () => void;
  onContinue: () => void;
}

export const Step4RearTiming: React.FC<Step4RearTimingProps> = ({
  rlMeasurement,
  rrMeasurement,
  hasMeasuredRear,
  rearEnabled,
  taBusy,
  taError,
  onMeasureRear,
  onSkipRear,
  onOpenManualMode,
  onBack,
  onContinue,
}) => {
  const { colors, preferences } = useApp();
  const unit = preferences.distanceUnit;
  const canProceed = !rearEnabled || hasMeasuredRear;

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
          position="rear"
          title="FADER POSITION · FULL REAR"
          caption="Set head unit fader to Full Rear, or skip if no rear speakers."
        />

        <TouchableOpacity
          onPress={onMeasureRear}
          disabled={taBusy}
          activeOpacity={0.85}
          style={[
            styles.measureCta,
            {
              backgroundColor: colors.primary,
              opacity: taBusy ? 0.7 : 1,
            },
          ]}
        >
          {taBusy ? (
            <ActivityIndicator color={colors.onPrimary} size="small" />
          ) : (
            <>
              <WaveformIcon size={17} color={colors.onPrimary} />
              <Text
                style={[styles.measureCtaText, { color: colors.onPrimary }]}
              >
                {hasMeasuredRear && rearEnabled
                  ? 'Re-measure Rear Speakers'
                  : 'Measure Rear Speakers'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={onSkipRear}
          disabled={taBusy}
          activeOpacity={0.75}
          style={styles.skipRearBtn}
        >
          <Text
            style={[
              styles.skipRearText,
              { color: !rearEnabled ? colors.emerald : colors.textSecondary },
            ]}
          >
            {!rearEnabled
              ? 'REAR SKIPPED · CONTINUE FRONT-ONLY'
              : 'SKIP REAR SPEAKERS'}
          </Text>
        </TouchableOpacity>

        <HairlineDivider spacing={14} />

        {/* 2-Column Telemetry Readout */}
        <View style={styles.telemetryGrid}>
          <View style={styles.telemetryCol}>
            <View style={styles.labelRow}>
              <Text style={[styles.telemetryLabel, { color: colors.textMuted }]}>
                REAR LEFT (RL)
              </Text>
              {rearEnabled && rlMeasurement && rlMeasurement.delayToAddMs <= 0.005 ? (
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
            <Text
              style={[
                styles.telemetryMs,
                {
                  color:
                    rearEnabled && rlMeasurement
                      ? colors.text
                      : colors.textMuted,
                },
              ]}
            >
              {!rearEnabled
                ? 'Skipped'
                : rlMeasurement
                ? `${rlMeasurement.delayToAddMs.toFixed(2)} ms`
                : '-- ms'}
            </Text>
            <Text
              style={[
                styles.telemetryDist,
                {
                  color:
                    rearEnabled && rlMeasurement
                      ? colors.accentBlue
                      : colors.textMuted,
                },
              ]}
            >
              {!rearEnabled
                ? 'Front-only mode'
                : rlMeasurement
                ? formatDistanceFromCm(rlMeasurement.delayToAddCm, unit, 1)
                : `-- ${unit}`}
            </Text>
          </View>

          <View
            style={[styles.vertHairline, { backgroundColor: colors.border }]}
          />

          <View style={styles.telemetryCol}>
            <View style={styles.labelRow}>
              <Text style={[styles.telemetryLabel, { color: colors.textMuted }]}>
                REAR RIGHT (RR)
              </Text>
              {rearEnabled && rrMeasurement && rrMeasurement.delayToAddMs <= 0.005 ? (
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
            <Text
              style={[
                styles.telemetryMs,
                {
                  color:
                    rearEnabled && rrMeasurement
                      ? colors.text
                      : colors.textMuted,
                },
              ]}
            >
              {!rearEnabled
                ? 'Skipped'
                : rrMeasurement
                ? `${rrMeasurement.delayToAddMs.toFixed(2)} ms`
                : '-- ms'}
            </Text>
            <Text
              style={[
                styles.telemetryDist,
                {
                  color:
                    rearEnabled && rrMeasurement
                      ? colors.accentBlue
                      : colors.textMuted,
                },
              ]}
            >
              {!rearEnabled
                ? 'Front-only mode'
                : rrMeasurement
                ? formatDistanceFromCm(rrMeasurement.delayToAddCm, unit, 1)
                : `-- ${unit}`}
            </Text>
          </View>
        </View>
      </ScrollView>

      <SetupStickyFooter
        onBack={onBack}
        backDisabled={taBusy}
        onPrimary={onContinue}
        primaryLabel="Continue"
        primaryDisabled={!canProceed || taBusy}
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
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  measureCtaText: {
    fontFamily: FONTS.bold,
    fontSize: 14,
  },
  skipRearBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  skipRearText: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    letterSpacing: 0.9,
  },
  telemetryGrid: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  telemetryCol: {
    flex: 1,
    paddingHorizontal: 4,
  },
  vertHairline: {
    width: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
  },
  telemetryLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 0.9,
  },
  labelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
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
  telemetryMs: {
    fontFamily: FONTS.bold,
    fontSize: 28,
    marginTop: 4,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  telemetryDist: {
    fontFamily: FONTS.semiBold,
    fontSize: 12.5,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
});
