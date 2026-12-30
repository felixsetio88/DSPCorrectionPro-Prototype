import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { CrossoverRecommendation } from '../types';

interface CrossoverDiagramProps {
  crossover: CrossoverRecommendation;
}

export const CrossoverDiagram: React.FC<CrossoverDiagramProps> = ({
  crossover,
}) => {
  const { colors } = useApp();

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.pillRow}>
        <View
          style={[
            styles.pill,
            { backgroundColor: colors.surfaceMuted, borderColor: colors.accentBlue },
          ]}
        >
          <Text style={[styles.pillLabel, { color: colors.textSecondary }]}>
            Doors HPF
          </Text>
          <Text style={[styles.pillVal, { color: colors.accentBlue }]}>
            {crossover.frontRearHpfHz} Hz • {crossover.frontRearSlopeDbOct} dB/oct
          </Text>
        </View>

        {crossover.hasSubwoofer && crossover.subLpfHz ? (
          <View
            style={[
              styles.pill,
              { backgroundColor: colors.surfaceMuted, borderColor: colors.primary },
            ]}
          >
            <Text style={[styles.pillLabel, { color: colors.textSecondary }]}>
              Sub LPF
            </Text>
            <Text style={[styles.pillVal, { color: colors.primary }]}>
              {crossover.subLpfHz} Hz • {crossover.subSlopeDbOct} dB/oct
            </Text>
          </View>
        ) : null}
      </View>

      <Svg width="100%" height={86} viewBox="0 0 300 86">
        {/* 0 dB reference line */}
        <Line
          x1={16}
          y1={24}
          x2={284}
          y2={24}
          stroke={colors.chartGrid}
          strokeWidth={1}
          strokeDasharray="3,3"
        />
        {/* Crossover frequency marker */}
        <Line
          x1={122}
          y1={10}
          x2={122}
          y2={70}
          stroke={colors.warning}
          strokeWidth={1.2}
          strokeDasharray="3,3"
        />
        <SvgText
          x={122}
          y={81}
          fontSize={9.5}
          fontWeight="bold"
          fill={colors.warning}
          textAnchor="middle"
        >
          {crossover.frontRearHpfHz} Hz XO
        </SvgText>

        {/* Sub LPF curve */}
        {crossover.hasSubwoofer ? (
          <Path
            d="M 16 24 L 96 24 Q 122 25 148 70"
            stroke={colors.primary}
            strokeWidth={2.4}
            fill="none"
          />
        ) : null}

        {/* Door Speakers HPF curve */}
        <Path
          d="M 96 70 Q 122 25 148 24 L 284 24"
          stroke={colors.accentBlue}
          strokeWidth={2.4}
          fill="none"
        />

        <SvgText x={22} y={78} fontSize={8.5} fill={colors.textMuted}>
          20 Hz
        </SvgText>
        <SvgText
          x={280}
          y={78}
          fontSize={8.5}
          fill={colors.textMuted}
          textAnchor="end"
        >
          20 kHz
        </SvgText>
      </Svg>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  pill: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  pillLabel: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
  },
  pillVal: {
    fontFamily: FONTS.bold,
    fontSize: 13,
    marginTop: 1,
  },
});
