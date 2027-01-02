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

interface Step3FrontTimingProps {
  flMeasurement?: ChannelTimingMeasurement;
  frMeasurement?: ChannelTimingMeasurement;
  hasMeasuredFront: boolean;
  taBusy: boolean;
  taError: string | null;
  onMeasureFront: () => void;
  onOpenManualMode: () => void;
  onBack: () => void;
  onContinue: () => void;
}

export const Step3FrontTiming: React.FC<Step3FrontTimingProps> = ({
  flMeasurement,
  frMeasurement,
  hasMeasuredFront,
  taBusy,
  taError,
  onMeasureFront,
  onOpenManualMode,
  onBack,
  onContinue,
}) => {
  const { colors, routeInfo, preferences } = useApp();
  const isBt = Boolean(
    routeInfo?.isBluetoothOutput || routeInfo?.isBluetoothInput,
  );
  const unit = preferences.distanceUnit;

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {isBt ? (
          <View style={styles.bannerWrap}>
            <BluetoothNoticeBanner
              onManualDistancePress={onOpenManualMode}
              manualActive={false}
            />
          </View>
        ) : (
          <View style={styles.manualFallbackRow}>
            <TouchableOpacity
              onPress={onOpenManualMode}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.manualLinkBtn}
            >
              <Text style={[styles.manualLinkText, { color: colors.textMuted }]}>
                MANUAL {unit.toUpperCase()} ENTRY
              </Text>
            </TouchableOpacity>
          </View>
        )}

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
          position="front"
          title="FADER POSITION · FULL FRONT"
          caption="Set head unit fader to Full Front before measuring."
        />

        <TouchableOpacity
          onPress={onMeasureFront}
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
                {hasMeasuredFront
                  ? 'Re-measure Front Speakers'
                  : 'Measure Front Speakers'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        <HairlineDivider spacing={18} />

        {/* 2-Column Telemetry Readout */}
        <View style={styles.telemetryGrid}>
          <View style={styles.telemetryCol}>
            <View style={styles.labelRow}>
              <Text style={[styles.telemetryLabel, { color: colors.textMuted }]}>
                FRONT LEFT (FL)
              </Text>
              {flMeasurement && flMeasurement.delayToAddMs <= 0.005 ? (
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
                  color: flMeasurement ? colors.text : colors.textMuted,
                },
              ]}
            >
              {flMeasurement
                ? `${flMeasurement.delayToAddMs.toFixed(2)} ms`
                : '-- ms'}
            </Text>
            <Text
              style={[
                styles.telemetryDist,
                {
                  color: flMeasurement
                    ? colors.accentBlue
                    : colors.textMuted,
                },
              ]}
            >
              {flMeasurement
                ? formatDistanceFromCm(flMeasurement.delayToAddCm, unit, 1)
                : `-- ${unit}`}
            </Text>
          </View>

          <View
            style={[
              styles.vertHairline,
              { backgroundColor: colors.border },
            ]}
          />

          <View style={styles.telemetryCol}>
            <View style={styles.labelRow}>
              <Text style={[styles.telemetryLabel, { color: colors.textMuted }]}>
                FRONT RIGHT (FR)
              </Text>
              {frMeasurement && frMeasurement.delayToAddMs <= 0.005 ? (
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
                  color: frMeasurement ? colors.text : colors.textMuted,
                },
              ]}
            >
              {frMeasurement
                ? `${frMeasurement.delayToAddMs.toFixed(2)} ms`
                : '-- ms'}
            </Text>
            <Text
              style={[
                styles.telemetryDist,
                {
                  color: frMeasurement
                    ? colors.accentBlue
                    : colors.textMuted,
                },
              ]}
            >
              {frMeasurement
                ? formatDistanceFromCm(frMeasurement.delayToAddCm, unit, 1)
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
        primaryDisabled={!hasMeasuredFront || taBusy}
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
    marginBottom: 14,
  },
  manualFallbackRow: {
    alignItems: 'flex-end',
    marginBottom: 4,
  },
  manualLinkBtn: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  manualLinkText: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.9,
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
