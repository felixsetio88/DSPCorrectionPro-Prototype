import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { CrossoverRecommendation } from '../types';

interface CrossoverDiagramProps {
  crossover: CrossoverRecommendation;
  compact?: boolean;
}

export const CrossoverDiagram: React.FC<CrossoverDiagramProps> = ({
  crossover,
  compact = false,
}) => {
  const { colors } = useApp();
  const xoHz = crossover.frontRearHpfHz;

  return (
    <View>
      {!compact ? (
        <View style={styles.headerRow}>
          <Text style={[styles.microTitle, { color: colors.textMuted }]}>
            RECOMMENDED CROSSOVER
          </Text>
          <Text style={[styles.slopeSummary, { color: colors.text }]}>
            {xoHz} Hz · {crossover.frontRearSlopeDbOct} dB/oct
          </Text>
        </View>
      ) : null}

      <View
        style={[
          styles.chartCard,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        <Svg width="100%" height={106} viewBox="0 0 320 106">
          {/* Baseline grid */}
          <Line
            x1={20}
            y1={82}
            x2={300}
            y2={82}
            stroke={colors.chartGrid}
            strokeWidth={1}
          />

          {/* Vertical dashed crossover frequency marker */}
          <Line
            x1={146}
            y1={14}
            x2={146}
            y2={84}
            stroke={colors.primary}
            strokeWidth={1.2}
            strokeDasharray="3,3"
          />
          <SvgText
            x={146}
            y={98}
            fontSize={9.5}
            fontFamily={FONTS.semiBold}
            fill={colors.primary}
            textAnchor="middle"
          >
            {xoHz} Hz
          </SvgText>

          {/* Subwoofer LPF curve (Emerald) */}
          {crossover.hasSubwoofer && crossover.subLpfHz ? (
            <>
              <SvgText
                x={24}
                y={22}
                fontSize={9}
                fontFamily={FONTS.bold}
                fill={colors.emerald}
              >
                SUB LPF {crossover.subLpfHz} Hz
              </SvgText>
              <Path
                d="M 22 30 L 114 30 Q 144 31 174 80"
                stroke={colors.emerald}
                strokeWidth={2.3}
                fill="none"
                strokeLinecap="round"
              />
            </>
          ) : null}

          {/* Door Speakers HPF curve (Cool Blue) */}
          <SvgText
            x={296}
            y={22}
            fontSize={9}
            fontFamily={FONTS.bold}
            fill={colors.accentBlue}
            textAnchor="end"
          >
            DOORS HPF {xoHz} Hz
          </SvgText>
          <Path
            d="M 118 80 Q 148 31 178 30 L 298 30"
            stroke={colors.accentBlue}
            strokeWidth={2.3}
            fill="none"
            strokeLinecap="round"
          />
        </Svg>
      </View>

      {!compact ? (
        <View style={styles.readoutGrid}>
          <View style={styles.readoutCol}>
            <Text
              style={[
                styles.readoutLabel,
                {
                  color: crossover.hasSubwoofer
                    ? colors.emerald
                    : colors.textMuted,
                },
              ]}
            >
              SUBWOOFER LPF
            </Text>
            <Text style={[styles.readoutValue, { color: colors.text }]}>
              {crossover.hasSubwoofer && crossover.subLpfHz
                ? `${crossover.subLpfHz} Hz`
                : 'Off'}
            </Text>
          </View>

          <View style={styles.readoutCol}>
            <Text
              style={[styles.readoutLabel, { color: colors.accentBlue }]}
            >
              DOOR SPEAKERS HPF
            </Text>
            <Text style={[styles.readoutValue, { color: colors.text }]}>
              {xoHz} Hz
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  microTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  slopeSummary: {
    fontFamily: FONTS.semiBold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  chartCard: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  readoutGrid: {
    flexDirection: 'row',
    marginTop: 14,
    gap: 16,
  },
  readoutCol: {
    flex: 1,
  },
  readoutLabel: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.9,
  },
  readoutValue: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
});
