import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { GearIcon } from './VectorIcons';

interface TopHeaderProps {
  title: string;
  subtitle?: string;
  rightAction?: React.ReactNode;
  customPillText?: string;
  customPillDotColor?: string;
}

function compactMicDisplayName(rawName: string | undefined): string {
  if (!rawName) return 'No Mic';
  const umikMatch = rawName.match(/UMIK-\d+/i);
  if (umikMatch) return umikMatch[0].toUpperCase();
  const stripped = rawName.replace(/\s*\([^)]*\)\s*/g, '').trim();
  if (stripped.length <= 14) return stripped || rawName;
  return `${stripped.slice(0, 12).trim()}…`;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  title,
  rightAction,
  customPillText,
  customPillDotColor,
}) => {
  const { colors, routeInfo, activeMicCalibration, openGlobalSettings } =
    useApp();

  const shortMic = compactMicDisplayName(routeInfo?.selectedInputName);
  const hasCalFile = Boolean(
    activeMicCalibration?.calFileName &&
      activeMicCalibration.points.length > 0,
  );
  const isCalibrated = Boolean(
    hasCalFile || (activeMicCalibration?.splOffsetDb ?? 0) !== 0,
  );

  const pillLabel = customPillText
    ? customPillText
    : `${shortMic}${hasCalFile ? ' · CAL' : ''}`;

  const dotColor =
    customPillDotColor ?? (isCalibrated ? colors.emerald : colors.accentBlue);

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
        {title}
      </Text>

      <View style={styles.rightCluster}>
        {rightAction}

        <TouchableOpacity
          onPress={openGlobalSettings}
          activeOpacity={0.78}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          accessibilityLabel="Active microphone and calibration status"
          style={[
            styles.statusPill,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <View style={[styles.dot, { backgroundColor: dotColor }]} />
          <Text
            style={[styles.pillText, { color: colors.text }]}
            numberOfLines={1}
          >
            {pillLabel}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={openGlobalSettings}
          activeOpacity={0.78}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
          accessibilityLabel="Open global settings"
          style={[
            styles.gearBtn,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <GearIcon size={16} color={colors.textMuted} />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 6,
    gap: 8,
  },
  title: {
    flexShrink: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 18,
    letterSpacing: -0.3,
  },
  rightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    minHeight: 32,
    maxWidth: 168,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  pillText: {
    fontFamily: FONTS.semiBold,
    fontSize: 10.5,
    letterSpacing: 0.4,
  },
  gearBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
