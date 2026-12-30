import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

interface TopHeaderProps {
  title: string;
  subtitle?: string;
  rightAction?: React.ReactNode;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  title,
  subtitle,
  rightAction,
}) => {
  const { colors, themeMode, toggleTheme, routeInfo, activeMicCalibration } =
    useApp();

  const micLabel = routeInfo?.selectedInputName ?? 'No Mic';
  const hasCal = Boolean(
    activeMicCalibration &&
      (activeMicCalibration.points.length > 0 ||
        activeMicCalibration.splOffsetDb !== 0),
  );

  return (
    <View style={[styles.container, { borderBottomColor: colors.border }]}>
      <View style={styles.leftCol}>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.metaRow}>
          <View
            style={[
              styles.micBadge,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={[
                styles.dot,
                { backgroundColor: hasCal ? colors.primary : colors.accentBlue },
              ]}
            />
            <Text
              style={[styles.micText, { color: colors.textSecondary }]}
              numberOfLines={1}
            >
              {micLabel}
              {activeMicCalibration?.calFileName ? ' • CAL' : ''}
            </Text>
          </View>
          {subtitle ? (
            <Text style={[styles.subText, { color: colors.textMuted }]}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.rightRow}>
        {rightAction}
        <TouchableOpacity
          onPress={toggleTheme}
          accessibilityLabel="Toggle dark or light theme"
          style={[
            styles.themeBtn,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          {themeMode === 'dark' ? (
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Circle cx="12" cy="12" r="5" stroke={colors.warning} strokeWidth="2" />
              <Path
                d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
                stroke={colors.warning}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </Svg>
          ) : (
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path
                d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"
                stroke={colors.text}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  leftCol: {
    flex: 1,
    marginRight: 10,
  },
  title: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    letterSpacing: -0.2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
    gap: 8,
  },
  micBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    borderWidth: 1,
    maxWidth: 220,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  micText: {
    fontFamily: FONTS.medium,
    fontSize: 11,
  },
  subText: {
    fontFamily: FONTS.regular,
    fontSize: 11,
  },
  rightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  themeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
