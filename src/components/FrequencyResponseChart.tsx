import React, { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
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
    peakFreqHz?: number;
    peakHold?: FrequencyCurvePoint[];
    snapshot?: FrequencyCurvePoint[];
    target?: FrequencyCurvePoint[];
  };
  series?: ChartSeries[];
  minDb?: number;
  maxDb?: number;
  emptyMessage?: string;
  borderless?: boolean;
  hideLegend?: boolean;
  rightBadgeText?: string;
  compactXAxis?: boolean;
}

const RTA_GRID_FREQS = [20, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 20000];
const COMPACT_GRID_FREQS = [20, 100, 1000, 20000];

function formatHz(f: number): string {
  if (f >= 1000) return `${f / 1000}k`;
  return `${f}`;
}

export const FrequencyResponseChart: React.FC<FrequencyResponseChartProps> = ({
  height = 220,
  rtaMode,
  series,
  minDb: fixedMinDb,
  maxDb: fixedMaxDb,
  emptyMessage = 'Waiting for real microphone capture...',
  borderless = false,
  hideLegend = false,
  rightBadgeText,
  compactXAxis = false,
}) => {
  const { colors } = useApp();
  const [width, setWidth] = useState(340);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 40 && Math.abs(w - width) > 2) {
      setWidth(w);
    }
  };

  const padL = 30;
  const padR = 10;
  const padT = 12;
  const padB = 22;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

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
      maxDb = Math.max(minDb + 25, Math.ceil((hi + 6) / 10) * 10);
    } else {
      if (hi > maxDb - 3) {
        maxDb = Math.ceil((hi + 6) / 10) * 10;
      }
      if (lo < minDb) {
        minDb = Math.max(0, Math.floor((lo - 5) / 10) * 10);
      }
    }
  }

  const logMin = Math.log10(20);
  const logSpan = Math.log10(20000) - logMin;

  const mapX = (freqHz: number): number => {
    const f = Math.max(20, Math.min(20000, freqHz));
    return padL + ((Math.log10(f) - logMin) / logSpan) * plotW;
  };

  const mapY = (db: number): number => {
    const clamped = Math.max(minDb, Math.min(maxDb, db));
    return padT + plotH - ((clamped - minDb) / Math.max(1, maxDb - minDb)) * plotH;
  };

  const buildLineOrAreaPath = (
    pts: FrequencyCurvePoint[],
    closeArea = false,
  ): string => {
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

  // Single-<Path> compound SVG bar builder for 60fps RTA bar rendering + separate amber peak bar highlight
  const buildCompoundBarsPaths = (
    bands: FrequencyCurvePoint[],
    peakFreqHz?: number,
  ): { normalBarsPath: string; peakBarPath: string } => {
    if (bands.length === 0) return { normalBarsPath: '', peakBarPath: '' };

    let peakIdx = -1;
    if (typeof peakFreqHz === 'number' && peakFreqHz > 0) {
      let bestDist = Infinity;
      for (let i = 0; i < bands.length; i++) {
        const d = Math.abs(bands[i].freqHz - peakFreqHz);
        if (d < bestDist) {
          bestDist = d;
          peakIdx = i;
        }
      }
    } else {
      let maxVal = -Infinity;
      for (let i = 0; i < bands.length; i++) {
        if (bands[i].db > maxVal) {
          maxVal = bands[i].db;
          peakIdx = i;
        }
      }
    }

    const bottomY = (padT + plotH).toFixed(1);
    const normalChunks: string[] = [];
    let peakBarPath = '';

    for (let idx = 0; idx < bands.length; idx++) {
      const b = bands[idx];
      const xCenter = mapX(b.freqHz);
      const spanPx =
        idx < bands.length - 1
          ? mapX(bands[idx + 1].freqHz) - xCenter
          : idx > 0
          ? xCenter - mapX(bands[idx - 1].freqHz)
          : 6;
      const barW = Math.max(1.4, Math.min(13, spanPx * 0.72));
      const x0 = (xCenter - barW / 2).toFixed(1);
      const x1 = (xCenter + barW / 2).toFixed(1);
      const yTop = Math.min(padT + plotH - 1, mapY(b.db)).toFixed(1);
      const rectCmd = `M${x0},${bottomY}V${yTop}H${x1}V${bottomY}Z`;

      if (idx === peakIdx) {
        peakBarPath = rectCmd;
      } else {
        normalChunks.push(rectCmd);
      }
    }

    return {
      normalBarsPath: normalChunks.join(''),
      peakBarPath,
    };
  };

  const dbTicks: number[] = [];
  const spanDb = maxDb - minDb;
  const step = spanDb >= 65 ? 15 : spanDb >= 40 ? 10 : 10;
  for (let v = minDb; v <= maxDb; v += step) {
    dbTicks.push(v);
  }
  if (dbTicks[dbTicks.length - 1] !== maxDb && maxDb - dbTicks[dbTicks.length - 1] >= 8) {
    dbTicks.push(maxDb);
  }

  const xGridFreqs = compactXAxis ? COMPACT_GRID_FREQS : RTA_GRID_FREQS;
  const legendItems = !hideLegend && series ? series.filter(s => s.points.length > 0) : [];

  const rtaBars =
    rtaMode && rtaMode.style === 'bars' && hasData
      ? buildCompoundBarsPaths(rtaMode.liveBands, rtaMode.peakFreqHz)
      : null;

  return (
    <View
      onLayout={onLayout}
      style={[
        styles.wrapper,
        !borderless && {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 12,
        },
      ]}
    >
      {legendItems.length > 0 || rightBadgeText ? (
        <View style={styles.legendRow}>
          <View style={styles.legendLeft}>
            {legendItems.map(item => (
              <View key={item.id} style={styles.legendItem}>
                <View
                  style={[styles.legendSwatch, { backgroundColor: item.color }]}
                />
                <Text style={[styles.legendLabel, { color: item.color }]}>
                  {item.label.toUpperCase()}
                </Text>
              </View>
            ))}
          </View>
          {rightBadgeText ? (
            <View
              style={[
                styles.passBadge,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.borderStrong,
                },
              ]}
            >
              <Text style={[styles.passBadgeText, { color: colors.primary }]}>
                {rightBadgeText}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id="rtaAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={colors.accentBlue} stopOpacity="0.38" />
            <Stop offset="100%" stopColor={colors.accentBlue} stopOpacity="0.02" />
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
                x={padL - 6}
                y={y + 3.2}
                fontSize={9}
                fontFamily={FONTS.medium}
                fill={colors.textMuted}
                textAnchor="end"
              >
                {tick}
              </SvgText>
            </G>
          );
        })}

        {/* Vertical Log-Frequency Grid */}
        {xGridFreqs.map(gf => {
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
                y={padT + plotH + 14}
                fontSize={9}
                fontFamily={FONTS.medium}
                fill={colors.textMuted}
                textAnchor={
                  gf === 20 ? 'start' : gf === 20000 ? 'end' : 'middle'
                }
              >
                {formatHz(gf)}
              </SvgText>
            </G>
          );
        })}

        {/* RTA Rendering Mode */}
        {rtaMode && hasData ? (
          <G>
            {rtaMode.style === 'bars' && rtaBars ? (
              <>
                {rtaBars.normalBarsPath ? (
                  <Path
                    d={rtaBars.normalBarsPath}
                    fill={colors.accentBlue}
                    opacity={0.86}
                  />
                ) : null}
                {rtaBars.peakBarPath ? (
                  <Path d={rtaBars.peakBarPath} fill={colors.primary} />
                ) : null}
              </>
            ) : rtaMode.style === 'area' ? (
              <>
                <Path
                  d={buildLineOrAreaPath(rtaMode.liveBands, true)}
                  fill="url(#rtaAreaGrad)"
                />
                <Path
                  d={buildLineOrAreaPath(rtaMode.liveBands, false)}
                  stroke={colors.accentBlue}
                  strokeWidth={2}
                  fill="none"
                />
              </>
            ) : (
              <Path
                d={buildLineOrAreaPath(rtaMode.liveBands, false)}
                stroke={colors.accentBlue}
                strokeWidth={2}
                fill="none"
              />
            )}

            {/* Snapshot Reference Overlay */}
            {rtaMode.snapshot && rtaMode.snapshot.length >= 2 ? (
              <Path
                d={buildLineOrAreaPath(rtaMode.snapshot, false)}
                stroke={colors.textSecondary}
                strokeWidth={1.5}
                strokeDasharray="3,3"
                fill="none"
              />
            ) : null}

            {/* Peak Hold Overlay */}
            {rtaMode.peakHold && rtaMode.peakHold.length >= 2 ? (
              <Path
                d={buildLineOrAreaPath(rtaMode.peakHold, false)}
                stroke={colors.primary}
                strokeWidth={1.3}
                fill="none"
                opacity={0.85}
              />
            ) : null}

            {/* Target Curve Overlay (Emerald dashed per Stitch RTA spec) */}
            {rtaMode.target && rtaMode.target.length >= 2 ? (
              <Path
                d={buildLineOrAreaPath(rtaMode.target, false)}
                stroke={colors.emerald}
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
                  d={buildLineOrAreaPath(s.points, false)}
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
    overflow: 'hidden',
    position: 'relative',
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 2,
    gap: 8,
  },
  legendLeft: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendSwatch: {
    width: 9,
    height: 2.5,
    borderRadius: 1.5,
  },
  legendLabel: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  passBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  passBadgeText: {
    fontFamily: FONTS.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
    fontVariant: ['tabular-nums'],
  },
  emptyOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  emptyText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
});
