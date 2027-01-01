import React, { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { FrequencyCurvePoint, RtaDisplayStyle } from '../types';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  points: FrequencyCurvePoint[];
  dashed?: boolean;
  strokeWidth?: number;
  fillArea?: boolean;
}

interface FrequencyResponseChartProps {
  height?: number;
  rtaMode?: {
    style: RtaDisplayStyle;
    liveBands: FrequencyCurvePoint[];
    peakHold?: FrequencyCurvePoint[];
    snapshot?: FrequencyCurvePoint[];
    target?: FrequencyCurvePoint[];
  };
  series?: ChartSeries[];
  minDb?: number;
  maxDb?: number;
  emptyMessage?: string;
}

const GRID_FREQS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

function formatHz(f: number): string {
  if (f >= 1000) return `${f / 1000}k`;
  return `${f}`;
}

export const FrequencyResponseChart: React.FC<FrequencyResponseChartProps> = ({
  height = 235,
  rtaMode,
  series,
  minDb: fixedMinDb,
  maxDb: fixedMaxDb,
  emptyMessage = 'Waiting for real microphone capture...',
}) => {
  const { colors } = useApp();
  const [width, setWidth] = useState(340);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 40 && Math.abs(w - width) > 2) {
      setWidth(w);
    }
  };

  const padL = 34;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  // Determine dynamic or auto-expanded dB range
  let allDb: number[] = [];
  if (rtaMode) {
    allDb = rtaMode.liveBands.map(p => p.db);
    if (rtaMode.peakHold) allDb.push(...rtaMode.peakHold.map(p => p.db));
    if (rtaMode.snapshot) allDb.push(...rtaMode.snapshot.map(p => p.db));
    if (rtaMode.target) allDb.push(...rtaMode.target.map(p => p.db));
  } else if (series) {
    for (const s of series) {
      for (const pt of s.points) allDb.push(pt.db);
    }
  }

  const hasData = rtaMode
    ? rtaMode.liveBands.length >= 2 || (rtaMode.snapshot?.length ?? 0) >= 2
    : allDb.length >= 2;

  let minDb = fixedMinDb ?? 30;
  let maxDb = fixedMaxDb ?? 100;

  if (allDb.length >= 2) {
    const lo = Math.min(...allDb);
    const hi = Math.max(...allDb);
    if (fixedMinDb === undefined || fixedMaxDb === undefined) {
      minDb = Math.max(0, Math.floor((lo - 6) / 10) * 10);
      maxDb = Math.max(minDb + 30, Math.ceil((hi + 6) / 10) * 10);
    } else {
      // Auto-expand ceiling/floor if calibrated high-SPL car audio (>105 dB) exceeds default bounds
      if (hi > maxDb - 3) {
        maxDb = Math.ceil((hi + 6) / 10) * 10;
      }
      if (lo < minDb) {
        minDb = Math.max(0, Math.floor((lo - 5) / 10) * 10);
      }
    }
  }

  const logMin = Math.log10(20);
  const logSpan = Math.log10(20000) - logMin; // 3.0

  const mapX = (freqHz: number): number => {
    const f = Math.max(20, Math.min(20000, freqHz));
    return padL + ((Math.log10(f) - logMin) / logSpan) * plotW;
  };

  const mapY = (db: number): number => {
    const clamped = Math.max(minDb, Math.min(maxDb, db));
    return padT + plotH - ((clamped - minDb) / Math.max(1, maxDb - minDb)) * plotH;
  };

  const buildPath = (pts: FrequencyCurvePoint[], closeArea = false): string => {
    if (pts.length < 2) return '';
    const coords = pts.map(
      p => `${mapX(p.freqHz).toFixed(1)},${mapY(p.db).toFixed(1)}`,
    );
    let d = `M ${coords[0]} L ${coords.slice(1).join(' L ')}`;
    if (closeArea) {
      const lastX = mapX(pts[pts.length - 1].freqHz).toFixed(1);
      const firstX = mapX(pts[0].freqHz).toFixed(1);
      const bottomY = (padT + plotH).toFixed(1);
      d += ` L ${lastX},${bottomY} L ${firstX},${bottomY} Z`;
    }
    return d;
  };

  const dbTicks: number[] = [];
  const step = maxDb - minDb > 50 ? 15 : 10;
  for (let v = minDb; v <= maxDb; v += step) {
    dbTicks.push(v);
  }

  const legendItems = series
    ? series.filter(s => s.points.length > 0)
    : [];

  return (
    <View
      onLayout={onLayout}
      style={[
        styles.wrapper,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      {legendItems.length > 0 ? (
        <View style={styles.legendRow}>
          {legendItems.map(item => (
            <View key={item.id} style={styles.legendItem}>
              <View
                style={[styles.legendSwatch, { backgroundColor: item.color }]}
              />
              <Text style={[styles.legendLabel, { color: colors.textSecondary }]}>
                {item.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id="rtaAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={colors.primary} stopOpacity="0.45" />
            <Stop offset="100%" stopColor={colors.primary} stopOpacity="0.03" />
          </LinearGradient>
        </Defs>

        {/* Horizontal dB Grid */}
        {dbTicks.map(tick => {
          const y = mapY(tick);
          return (
            <G key={`db-${tick}`}>
              <Line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke={colors.chartGrid}
                strokeWidth={1}
              />
              <SvgText
                x={padL - 5}
                y={y + 3.5}
                fontSize={9.5}
                fill={colors.textMuted}
                textAnchor="end"
              >
                {tick}
              </SvgText>
            </G>
          );
        })}

        {/* Vertical Log-Frequency Grid */}
        {GRID_FREQS.map(gf => {
          const x = mapX(gf);
          return (
            <G key={`hz-${gf}`}>
              <Line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke={colors.chartGrid}
                strokeWidth={1}
              />
              <SvgText
                x={x}
                y={padT + plotH + 15}
                fontSize={9.5}
                fill={colors.textMuted}
                textAnchor="middle"
              >
                {formatHz(gf)}
              </SvgText>
            </G>
          );
        })}

        {/* RTA Rendering Mode */}
        {rtaMode && hasData ? (
          <G>
            {rtaMode.style === 'bars' ? (
              rtaMode.liveBands.map((b, idx) => {
                const xCenter = mapX(b.freqHz);
                const spanPx =
                  idx < rtaMode.liveBands.length - 1
                    ? mapX(rtaMode.liveBands[idx + 1].freqHz) - xCenter
                    : idx > 0
                    ? xCenter - mapX(rtaMode.liveBands[idx - 1].freqHz)
                    : 6;
                const barW = Math.max(1.5, Math.min(12, spanPx * 0.76));
                const yTop = mapY(b.db);
                const barH = Math.max(1, padT + plotH - yTop);
                return (
                  <Rect
                    key={`bar-${idx}`}
                    x={xCenter - barW / 2}
                    y={yTop}
                    width={barW}
                    height={barH}
                    rx={barW > 3 ? 1.5 : 0}
                    fill={colors.primary}
                    opacity={0.9}
                  />
                );
              })
            ) : rtaMode.style === 'area' ? (
              <>
                <Path
                  d={buildPath(rtaMode.liveBands, true)}
                  fill="url(#rtaAreaGrad)"
                />
                <Path
                  d={buildPath(rtaMode.liveBands, false)}
                  stroke={colors.primary}
                  strokeWidth={2}
                  fill="none"
                />
              </>
            ) : (
              <Path
                d={buildPath(rtaMode.liveBands, false)}
                stroke={colors.primary}
                strokeWidth={2}
                fill="none"
              />
            )}

            {/* Snapshot Reference Overlay */}
            {rtaMode.snapshot && rtaMode.snapshot.length >= 2 ? (
              <Path
                d={buildPath(rtaMode.snapshot, false)}
                stroke={colors.accentBlue}
                strokeWidth={1.5}
                strokeDasharray="3,3"
                fill="none"
              />
            ) : null}

            {/* Peak Hold Overlay */}
            {rtaMode.peakHold && rtaMode.peakHold.length >= 2 ? (
              <Path
                d={buildPath(rtaMode.peakHold, false)}
                stroke={colors.chartBefore}
                strokeWidth={1.3}
                fill="none"
                opacity={0.85}
              />
            ) : null}

            {/* Target Curve Overlay */}
            {rtaMode.target && rtaMode.target.length >= 2 ? (
              <Path
                d={buildPath(rtaMode.target, false)}
                stroke={colors.chartTarget}
                strokeWidth={1.8}
                strokeDasharray="5,4"
                fill="none"
              />
            ) : null}
          </G>
        ) : null}

        {/* Multi-Series EQ / Report Rendering Mode */}
        {!rtaMode && series
          ? series.map(s => {
              if (s.points.length < 2) return null;
              return (
                <Path
                  key={s.id}
                  d={buildPath(s.points, false)}
                  stroke={s.color}
                  strokeWidth={s.strokeWidth ?? 2}
                  strokeDasharray={s.dashed ? '5,4' : undefined}
                  fill="none"
                />
              );
            })
          : null}
      </Svg>

      {!hasData ? (
        <View style={styles.emptyOverlay} pointerEvents="none">
          <Text style={[styles.emptyText, { color: colors.textMuted }]}>
            {emptyMessage}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 12,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendSwatch: {
    width: 10,
    height: 3,
    borderRadius: 2,
  },
  legendLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
  },
  emptyOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  emptyText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    textAlign: 'center',
  },
});
