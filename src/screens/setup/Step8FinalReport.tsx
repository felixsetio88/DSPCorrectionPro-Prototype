import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FrequencyResponseChart } from '../../components/FrequencyResponseChart';
import { DownloadIcon, ShareIcon } from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { formatDistanceFromCm } from '../../services/storage';
import { FONTS } from '../../theme';
import { SpeakerChannelId, TuningReport } from '../../types';
import {
  EqBandGrid,
  HairlineDivider,
  SetupStickyFooter,
} from './SetupSharedUI';

interface Step8FinalReportProps {
  report: TuningReport;
  reportNameInput: string;
  onChangeReportName: (txt: string) => void;
  onCommitReportName: () => void;
  pdfFeedback: string | null;
  onDownloadPdf: () => void;
  onSharePdf: () => void;
}

export const Step8FinalReport: React.FC<Step8FinalReportProps> = ({
  report,
  reportNameInput,
  onChangeReportName,
  onCommitReportName,
  pdfFeedback,
  onDownloadPdf,
  onSharePdf,
}) => {
  const { colors, preferences } = useApp();
  const unit = preferences.distanceUnit;

  const activeTaOrder: SpeakerChannelId[] = ['FL', 'FR'];
  if (report.timeAlignment.rearEnabled) {
    activeTaOrder.push('RL', 'RR');
  }
  if (report.hasSubwoofer) {
    activeTaOrder.push('SUB');
  }

  const polarityDisplay = report.timeAlignment.polarityCheck
    ? `${report.timeAlignment.polarityCheck.recommendedPhase}°`
    : report.hasSubwoofer
    ? 'Unchecked'
    : 'N/A';

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Editable Session / Vehicle Name */}
        <Text style={[styles.microHeader, { color: colors.textMuted }]}>
          SESSION / VEHICLE NAME
        </Text>
        <TextInput
          value={reportNameInput}
          onChangeText={onChangeReportName}
          onBlur={onCommitReportName}
          onSubmitEditing={onCommitReportName}
          placeholder="Enter vehicle or session name"
          placeholderTextColor={colors.textMuted}
          style={[
            styles.nameInput,
            {
              color: colors.text,
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        />

        {/* Before vs. After Chart */}
        <View style={styles.chartHeaderRow}>
          <Text style={[styles.microHeader, { color: colors.textMuted }]}>
            BEFORE VS. AFTER
          </Text>
          <Text style={[styles.targetTag, { color: colors.emerald }]}>
            {report.targetCurveLabel.toUpperCase()}
          </Text>
        </View>

        <FrequencyResponseChart
          height={158}
          borderless
          compactXAxis
          series={[
            {
              id: 'before',
              label: 'Before',
              color: colors.chartBefore,
              points: report.initialBeforeCurve,
              strokeWidth: 1.8,
            },
            {
              id: 'after',
              label: report.usedActualAfterMeasurement
                ? 'Actual After'
                : 'Projected After',
              color: colors.chartAfter,
              points:
                report.finalAfterCurve.length > 0
                  ? report.finalAfterCurve
                  : report.projectedFinalCurve,
              strokeWidth: 2.2,
            },
            {
              id: 'target',
              label: 'Target',
              color: colors.chartTarget,
              points: report.targetCurve,
              dashed: true,
              strokeWidth: 1.5,
            },
          ]}
        />

        <HairlineDivider spacing={12} />

        {/* 3-Column Summary Row (DOORS HPF, SUB LPF, POLARITY) */}
        <View style={styles.threeColRow}>
          <View style={styles.summaryCol}>
            <Text style={[styles.microHeader, { color: colors.textMuted }]}>
              DOORS HPF
            </Text>
            <Text style={[styles.summaryVal, { color: colors.text }]}>
              {report.crossover.frontRearHpfHz} Hz
            </Text>
          </View>

          <View style={styles.summaryCol}>
            <Text style={[styles.microHeader, { color: colors.textMuted }]}>
              SUB LPF
            </Text>
            <Text style={[styles.summaryVal, { color: colors.text }]}>
              {report.hasSubwoofer && report.crossover.subLpfHz
                ? `${report.crossover.subLpfHz} Hz`
                : 'Off'}
            </Text>
          </View>

          <View style={styles.summaryCol}>
            <Text style={[styles.microHeader, { color: colors.textMuted }]}>
              POLARITY
            </Text>
            <Text
              style={[
                styles.summaryVal,
                {
                  color: report.timeAlignment.polarityCheck
                    ? colors.emerald
                    : colors.textSecondary,
                },
              ]}
            >
              {polarityDisplay}
            </Text>
          </View>
        </View>

        <HairlineDivider spacing={12} />

        {/* Complete Time Alignment Table */}
        <Text
          style={[
            styles.microHeader,
            { color: colors.textMuted, marginBottom: 8 },
          ]}
        >
          TIME ALIGNMENT ({activeTaOrder.join(' / ')})
        </Text>

        <View style={styles.taTableGrid}>
          {activeTaOrder.map(ch => {
            const m = report.timeAlignment.channels[ch];
            const isSub = ch === 'SUB';
            const polSuffix =
              isSub && report.timeAlignment.polarityCheck
                ? ` · ${report.timeAlignment.polarityCheck.recommendedPhase}°`
                : '';

            return (
              <View
                key={`rep-ta-${ch}`}
                style={[
                  styles.taRowCell,
                  isSub && styles.taRowCellWide,
                ]}
              >
                <Text
                  style={[
                    styles.taLineText,
                    { color: isSub ? colors.emerald : colors.text },
                  ]}
                >
                  {ch}:{' '}
                  {m
                    ? `${m.delayToAddMs.toFixed(2)} ms · ${formatDistanceFromCm(
                        m.delayToAddCm,
                        unit,
                        1,
                      )}${polSuffix}`
                    : '--'}
                </Text>
              </View>
            );
          })}
        </View>

        <HairlineDivider spacing={12} />

        {/* Full Structured Multi-Column Head Unit EQ Table */}
        <Text
          style={[
            styles.microHeader,
            { color: colors.textMuted, marginBottom: 8 },
          ]}
        >
          HEAD UNIT EQ TABLE ({report.finalEqBands.length}-BAND)
        </Text>

        <EqBandGrid
          bands={report.finalEqBands}
          variant="compact_table"
        />

        {pdfFeedback ? (
          <View
            style={[
              styles.pdfToast,
              {
                backgroundColor: colors.emeraldMuted,
                borderColor: colors.emerald,
              },
            ]}
          >
            <Text style={[styles.pdfToastText, { color: colors.emerald }]}>
              {pdfFeedback}
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <SetupStickyFooter
        onBack={onDownloadPdf}
        backLabel="Download PDF"
        backIcon={<DownloadIcon size={15} color={colors.text} />}
        onPrimary={onSharePdf}
        primaryLabel="Share PDF"
        primaryIcon="custom"
        customPrimaryIcon={<ShareIcon size={15} color={colors.onPrimary} />}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 22,
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  nameInput: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontFamily: FONTS.semiBold,
    fontSize: 14,
    marginTop: 7,
    marginBottom: 14,
  },
  chartHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  targetTag: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  threeColRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  summaryCol: {
    flex: 1,
  },
  summaryVal: {
    fontFamily: FONTS.bold,
    fontSize: 15,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  taTableGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 5,
  },
  taRowCell: {
    width: '50%',
    paddingRight: 8,
  },
  taRowCellWide: {
    width: '100%',
    marginTop: 2,
  },
  taLineText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  pdfToast: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
  },
  pdfToastText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
  },
});
