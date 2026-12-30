import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

export const MicPlacementVisual: React.FC = () => {
  const { colors } = useApp();

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Svg width={110} height={88} viewBox="0 0 110 88">
        {/* Seat Backrest & Headrest */}
        <Path
          d="M 28 78 L 36 36 Q 38 28 45 28 L 52 28 Q 56 28 55 36 L 48 78 Z"
          fill={colors.surfaceMuted}
          stroke={colors.border}
          strokeWidth={1.6}
        />
        <Rect
          x={38}
          y={10}
          width={17}
          height={16}
          rx={6}
          fill={colors.surfaceElevated}
          stroke={colors.border}
          strokeWidth={1.6}
        />

        {/* Ear-height horizontal guide */}
        <Line
          x1={56}
          y1={18}
          x2={95}
          y2={18}
          stroke={colors.primary}
          strokeWidth={1.2}
          strokeDasharray="3,3"
        />

        {/* Microphone Icon at Driver Ear Height */}
        <Circle
          cx={74}
          cy={18}
          r={11}
          fill={colors.primaryMuted}
          stroke={colors.primary}
          strokeWidth={1.5}
        />
        <Rect x={71.5} y={12} width={5} height={9} rx={2.5} fill={colors.primary} />
        <Path
          d="M 69 18 Q 74 25 79 18 M 74 23 L 74 27"
          stroke={colors.primary}
          strokeWidth={1.4}
          fill="none"
        />
        <SvgText
          x={74}
          y={42}
          fontSize={8}
          fontWeight="bold"
          fill={colors.primary}
          textAnchor="middle"
        >
          EAR HEIGHT
        </SvgText>
      </Svg>

      <View style={styles.infoCol}>
        <Text style={[styles.heading, { color: colors.text }]}>
          Driver Ear Position
        </Text>
        <Text style={[styles.sub, { color: colors.textSecondary }]}>
          Hold or mount mic at headrest ear height, pointing up. Close doors & windows.
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  infoCol: {
    flex: 1,
  },
  heading: {
    fontFamily: FONTS.semiBold,
    fontSize: 14,
    marginBottom: 2,
  },
  sub: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    lineHeight: 17,
  },
});
