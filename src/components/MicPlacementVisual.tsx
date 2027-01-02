import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Line,
  Path,
  Polyline,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

export const MicPlacementVisual: React.FC = () => {
  const { colors } = useApp();

  return (
    <View style={styles.row}>
      <Svg width={86} height={82} viewBox="0 0 86 82">
        {/* Driver seat backrest + headrest outline */}
        <Circle
          cx={23}
          cy={20}
          r={8}
          fill="none"
          stroke={colors.textMuted}
          strokeWidth={1.5}
        />
        <Path
          d="M 15 74 L 18 34 Q 19 29 24 29 L 27 29 Q 31 29 30 35 L 26 74"
          fill="none"
          stroke={colors.textMuted}
          strokeWidth={1.5}
          strokeLinecap="round"
        />

        {/* Driver profile silhouette circle */}
        <Circle
          cx={42}
          cy={22}
          r={8}
          fill="none"
          stroke={colors.textSecondary}
          strokeWidth={1.5}
        />
        <Path
          d="M 35 74 L 37 36 Q 38 31 43 31 L 47 31"
          fill="none"
          stroke={colors.textSecondary}
          strokeWidth={1.5}
          strokeLinecap="round"
        />

        {/* Dashed ear-height alignment line */}
        <Line
          x1={50}
          y1={22}
          x2={64}
          y2={22}
          stroke={colors.textMuted}
          strokeWidth={1}
          strokeDasharray="2,2"
        />

        {/* Vertical 90-deg upward microphone & amber arrow */}
        <Line
          x1={66}
          y1={36}
          x2={66}
          y2={14}
          stroke={colors.primary}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Polyline
          points="62.5 18 66 13.5 69.5 18"
          fill="none"
          stroke={colors.primary}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Rect
          x={64}
          y={22}
          width={4}
          height={10}
          rx={2}
          fill={colors.primary}
        />

        <SvgText
          x={66}
          y={48}
          fontSize={8}
          fontFamily={FONTS.bold}
          fill={colors.primary}
          textAnchor="middle"
        >
          EAR
        </SvgText>
      </Svg>

      <View style={styles.textCol}>
        <Text style={[styles.microLabel, { color: colors.textMuted }]}>
          MIC PLACEMENT
        </Text>
        <Text style={[styles.bodyText, { color: colors.text }]}>
          Hold or mount microphone at driver’s ear height, pointed upward at
          90°.
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 4,
  },
  textCol: {
    flex: 1,
  },
  microLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    marginBottom: 4,
  },
  bodyText: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 19,
  },
});
