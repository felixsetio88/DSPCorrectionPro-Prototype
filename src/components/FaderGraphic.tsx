import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Rect, Text as SvgText } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

export type FaderTargetPosition = 'front' | 'rear' | 'center';

interface FaderGraphicProps {
  position: FaderTargetPosition;
  caption: string;
}

export const FaderGraphic: React.FC<FaderGraphicProps> = ({
  position,
  caption,
}) => {
  const { colors } = useApp();

  const puckY = position === 'front' ? 22 : position === 'rear' ? 78 : 50;
  const frontActive = position === 'front' || position === 'center';
  const rearActive = position === 'rear' || position === 'center';

  return (
    <View
      style={[
        styles.rowCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Svg width={100} height={100} viewBox="0 0 100 100">
        <Rect
          x={6}
          y={6}
          width={88}
          height={88}
          rx={14}
          fill={colors.surfaceMuted}
          stroke={colors.border}
          strokeWidth={1.5}
        />
        {/* Crosshair Axes */}
        <Line
          x1={50}
          y1={14}
          x2={50}
          y2={86}
          stroke={colors.border}
          strokeWidth={1.5}
        />
        <Line
          x1={14}
          y1={50}
          x2={86}
          y2={50}
          stroke={colors.border}
          strokeWidth={1.5}
        />

        {/* Corner Speaker Dots */}
        <Circle
          cx={22}
          cy={22}
          r={5}
          fill={frontActive ? colors.primary : colors.border}
        />
        <Circle
          cx={78}
          cy={22}
          r={5}
          fill={frontActive ? colors.primary : colors.border}
        />
        <Circle
          cx={22}
          cy={78}
          r={5}
          fill={rearActive ? colors.primary : colors.border}
        />
        <Circle
          cx={78}
          cy={78}
          r={5}
          fill={rearActive ? colors.primary : colors.border}
        />

        <SvgText
          x={50}
          y={15}
          fontSize={8}
          fill={colors.textMuted}
          textAnchor="middle"
        >
          F
        </SvgText>
        <SvgText
          x={50}
          y={92}
          fontSize={8}
          fill={colors.textMuted}
          textAnchor="middle"
        >
          R
        </SvgText>

        {/* Fader Target Puck */}
        <Circle
          cx={50}
          cy={puckY}
          r={11}
          fill={colors.primaryMuted}
          stroke={colors.primary}
          strokeWidth={2}
        />
        <Circle cx={50} cy={puckY} r={4.5} fill={colors.primary} />
      </Svg>

      <View style={styles.textCol}>
        <Text style={[styles.badge, { color: colors.primary }]}>
          {position === 'front'
            ? 'HEAD UNIT FADER → FRONT'
            : position === 'rear'
            ? 'HEAD UNIT FADER → REAR'
            : 'HEAD UNIT FADER → CENTER'}
        </Text>
        <Text style={[styles.caption, { color: colors.text }]}>{caption}</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 14,
  },
  textCol: {
    flex: 1,
  },
  badge: {
    fontFamily: FONTS.bold,
    fontSize: 11.5,
    letterSpacing: 0.4,
    marginBottom: 3,
  },
  caption: {
    fontFamily: FONTS.medium,
    fontSize: 13.5,
    lineHeight: 19,
  },
});
