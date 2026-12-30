import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { ChannelTimingMeasurement, SpeakerChannelId } from '../types';

interface CarCabinDiagramProps {
  channels: Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>>;
  hasSubwoofer: boolean;
  rearEnabled?: boolean;
  activeChannels?: SpeakerChannelId[];
}

export const CarCabinDiagram: React.FC<CarCabinDiagramProps> = ({
  channels,
  hasSubwoofer,
  rearEnabled = true,
  activeChannels = [],
}) => {
  const { colors } = useApp();

  const renderPod = (
    id: SpeakerChannelId,
    cx: number,
    cy: number,
    labelX: number,
    labelY: number,
    enabled = true,
  ) => {
    if (!enabled) return null;
    const m = channels[id];
    const isActive = activeChannels.includes(id);
    const isMeasured = Boolean(m);

    const podStroke = isActive
      ? colors.warning
      : isMeasured
      ? colors.primary
      : colors.textMuted;
    const podFill = isActive
      ? colors.warningBg
      : isMeasured
      ? colors.primaryMuted
      : colors.surfaceMuted;

    return (
      <G key={id}>
        {/* Acoustic wave ray toward driver headrest (96, 118) */}
        {isMeasured || isActive ? (
          <Line
            x1={cx}
            y1={cy}
            x2={98}
            y2={116}
            stroke={isActive ? colors.warning : colors.primary}
            strokeWidth={1.1}
            strokeDasharray="3,3"
            opacity={0.55}
          />
        ) : null}

        <Circle
          cx={cx}
          cy={cy}
          r={isActive ? 14 : 11}
          fill={podFill}
          stroke={podStroke}
          strokeWidth={2}
        />
        <SvgText
          x={cx}
          y={cy + 3.5}
          fontSize={9}
          fontWeight="bold"
          fill={colors.text}
          textAnchor="middle"
        >
          {id}
        </SvgText>

        {/* Delay pill readout */}
        <Rect
          x={labelX - 38}
          y={labelY - 12}
          width={76}
          height={26}
          rx={7}
          fill={colors.surfaceElevated}
          stroke={isMeasured ? colors.primary : colors.border}
          strokeWidth={1}
        />
        <SvgText
          x={labelX}
          y={labelY - 1}
          fontSize={9.5}
          fontWeight="bold"
          fill={isMeasured ? colors.primary : colors.textMuted}
          textAnchor="middle"
        >
          {m ? `+${m.delayToAddMs.toFixed(2)} ms` : '-- ms'}
        </SvgText>
        <SvgText
          x={labelX}
          y={labelY + 10}
          fontSize={8.2}
          fill={colors.textSecondary}
          textAnchor="middle"
        >
          {m ? `${m.delayToAddCm.toFixed(1)} cm` : 'pending'}
        </SvgText>
      </G>
    );
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Svg width={280} height={270} viewBox="0 0 280 270">
        {/* Car Exterior Body Silhouette */}
        <Path
          d="M 80 20 Q 140 10 200 20 Q 222 28 226 65 L 228 215 Q 226 248 198 254 Q 140 260 82 254 Q 54 248 52 215 L 54 65 Q 58 28 80 20 Z"
          fill={colors.surfaceMuted}
          stroke={colors.border}
          strokeWidth={2}
        />

        {/* Windshield */}
        <Path
          d="M 70 58 Q 140 46 210 58 L 202 82 Q 140 74 78 82 Z"
          fill={colors.bg}
          stroke={colors.border}
          strokeWidth={1.2}
        />

        {/* Rear Glass */}
        <Path
          d="M 76 206 Q 140 212 204 206 L 198 226 Q 140 232 82 226 Z"
          fill={colors.bg}
          stroke={colors.border}
          strokeWidth={1.2}
        />

        {/* Driver Seat (Left) + Listening Position Mic Marker */}
        <Rect
          x={74}
          y={98}
          width={48}
          height={46}
          rx={10}
          fill={colors.surface}
          stroke={colors.accentBlue}
          strokeWidth={1.4}
        />
        <Circle
          cx={98}
          cy={116}
          r={7}
          fill={colors.accentBlue}
          opacity={0.25}
        />
        <Circle cx={98} cy={116} r={3.5} fill={colors.accentBlue} />
        <SvgText
          x={98}
          y={136}
          fontSize={7.5}
          fill={colors.accentBlue}
          textAnchor="middle"
        >
          EAR / MIC
        </SvgText>

        {/* Passenger Seat (Right) */}
        <Rect
          x={158}
          y={98}
          width={48}
          height={46}
          rx={10}
          fill={colors.surface}
          stroke={colors.border}
          strokeWidth={1.2}
        />

        {/* Rear Bench */}
        <Rect
          x={74}
          y={158}
          width={132}
          height={38}
          rx={9}
          fill={colors.surface}
          stroke={colors.border}
          strokeWidth={1.2}
        />

        {/* Speaker Pods & Readout Badges */}
        {renderPod('FL', 60, 84, 38, 42, true)}
        {renderPod('FR', 220, 84, 242, 42, true)}
        {renderPod('RL', 60, 174, 38, 212, rearEnabled)}
        {renderPod('RR', 220, 174, 242, 212, rearEnabled)}
        {renderPod('SUB', 140, 238, 140, 255, hasSubwoofer)}
      </Svg>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 8,
  },
});
