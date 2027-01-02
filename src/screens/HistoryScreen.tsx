import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { CarCabinDiagram } from '../components/CarCabinDiagram';
import { CrossoverDiagram } from '../components/CrossoverDiagram';
import { FrequencyResponseChart } from '../components/FrequencyResponseChart';
import { SegmentedControl } from '../components/SegmentedControl';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import {
  DownloadIcon,
  MoreHorizontalIcon,
  ShareIcon,
} from '../components/VectorIcons';
import { useApp } from '../context/AppContext';
import { TARGET_CURVE_OPTIONS } from '../dsp/targetCurves';
import { DSPAudioEngine } from '../native/DSPAudioEngine';
import { generateTuningReportPdfBase64 } from '../services/pdfGenerator';
import { formatDistanceFromCm } from '../services/storage';
import { FONTS } from '../theme';
import {
  FrequencyCurvePoint,
  HistoryItem,
  SpeakerChannelId,
  TuningReport,
} from '../types';
import { EqBandGrid, HairlineDivider } from './setup/SetupSharedUI';

type FilterKind = 'all' | 'tuning_report' | 'spl_reading';

const MiniCurveThumbnail: React.FC<{
  after: FrequencyCurvePoint[];
  target: FrequencyCurvePoint[];
}> = ({ after, target }) => {
  const { colors } = useApp();
  const w = 52;
  const h = 38;

  const buildMiniPath = (pts: FrequencyCurvePoint[]) => {
    if (pts.length < 2) return '';
    const dbs = pts.map(p => p.db);
    const lo = Math.min(...dbs) - 3;
    const hi = Math.max(...dbs) + 3;
    const span = Math.max(8, hi - lo);
    const logMin = Math.log10(20);
    const logSpan = Math.log10(20000) - logMin;

    const coords = pts.map(p => {
      const x =
        4 +
        ((Math.log10(Math.max(20, Math.min(20000, p.freqHz))) - logMin) /
          logSpan) *
          (w - 8);
      const y = h - 5 - ((p.db - lo) / span) * (h - 10);
      return `${x.toFixed(1)},${Math.max(3, Math.min(h - 3, y)).toFixed(1)}`;
    });
    return `M ${coords[0]} L ${coords.slice(1).join(' L ')}`;
  };

  return (
    <View
      style={[
        styles.thumbBox,
        {
          backgroundColor: colors.surface,
          borderColor: colors.borderStrong,
        },
      ]}
    >
      <Svg width={w} height={h}>
        {target.length >= 2 ? (
          <Path
            d={buildMiniPath(target)}
            stroke={colors.accentBlue}
            strokeWidth={1.1}
            strokeDasharray="2,2"
            fill="none"
            opacity={0.75}
          />
        ) : null}
        {after.length >= 2 ? (
          <Path
            d={buildMiniPath(after)}
            stroke={colors.emerald}
            strokeWidth={1.5}
            fill="none"
          />
        ) : null}
      </Svg>
    </View>
  );
};

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${months[d.getMonth()]} ${d.getDate()}`;
}

export const HistoryScreen: React.FC = () => {
  const { colors, preferences, historyItems, renameHistory, removeHistory } =
    useApp();

  const [filter, setFilter] = useState<FilterKind>('all');
  const [selectedReport, setSelectedReport] = useState<TuningReport | null>(
    null,
  );
  const [menuItem, setMenuItem] = useState<HistoryItem | null>(null);
  const [renamingItem, setRenamingItem] = useState<HistoryItem | null>(null);
  const [renameText, setRenameText] = useState('');
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  const visibleItems = historyItems.filter(item =>
    filter === 'all' ? true : item.kind === filter,
  );

  const handleExportPdf = async (
    report: TuningReport,
    mode: 'save' | 'share',
  ) => {
    try {
      const { pdfBase64 } = generateTuningReportPdfBase64(
        report,
        preferences.distanceUnit,
      );
      const res = await DSPAudioEngine.exportPdfFile({
        fileName: `${report.name}.pdf`,
        pdfBase64,
        mode,
      });
      setExportStatus(
        mode === 'share'
          ? 'Opened native PDF Share sheet'
          : `Saved PDF: ${res.savedPath}`,
      );
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
      }
      exportTimerRef.current = setTimeout(() => setExportStatus(null), 3500);
    } catch (err: any) {
      Alert.alert(
        'PDF Export',
        err?.message ?? 'Unable to export PDF report.',
      );
    }
  };

  const handleShareSplLog = async (item: Extract<HistoryItem, { kind: 'spl_reading' }>) => {
    try {
      await Share.share({
        message: `${item.name}\nLeq: ${item.leqDb.toFixed(1)} dB${item.weighting} | Min: ${item.minDb.toFixed(
          1,
        )} | Max: ${item.maxDb.toFixed(1)} | Peak: ${item.peakDb.toFixed(
          1,
        )}\nMic: ${item.micName} (${new Date(item.createdAt).toLocaleString()})`,
      });
    } catch {}
  };

  const confirmDelete = (item: HistoryItem) => {
    setMenuItem(null);
    Alert.alert(
      'Delete Entry',
      `Delete "${item.name}" permanently from History?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            if (selectedReport?.id === item.id) {
              setSelectedReport(null);
            }
            removeHistory(item.id);
          },
        },
      ],
    );
  };

  const unit = preferences.distanceUnit;

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader title="History" />

      <View style={styles.filterWrap}>
        <SegmentedControl<FilterKind>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'ALL' },
            { value: 'tuning_report', label: 'DSP REPORTS' },
            { value: 'spl_reading', label: 'SPL LOGS' },
          ]}
        />
      </View>

      {exportStatus ? (
        <View
          style={[
            styles.toast,
            {
              backgroundColor: colors.emeraldMuted,
              borderColor: colors.emerald,
            },
          ]}
        >
          <Text style={[styles.toastText, { color: colors.emerald }]}>
            {exportStatus}
          </Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {visibleItems.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>
              No Saved Measurements Yet
            </Text>
            <Text style={[styles.emptySub, { color: colors.textMuted }]}>
              Completed Easy Auto Setup reports and saved SPL logs appear here
              automatically.
            </Text>
          </View>
        ) : (
          visibleItems.map(item => {
            const shortDate = formatShortDate(item.createdAt);

            if (item.kind === 'tuning_report') {
              const targetShort =
                TARGET_CURVE_OPTIONS.find(t => t.id === item.targetCurveId)
                  ?.shortLabel ?? item.targetCurveLabel;
              const polMeta = item.timeAlignment.polarityCheck
                ? ` · ${item.timeAlignment.polarityCheck.recommendedPhase}°`
                : '';
              const metaLine = `${shortDate} · ${targetShort} · ${item.finalEqBands.length}-Band${polMeta}`;

              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => setSelectedReport(item)}
                  activeOpacity={0.76}
                  style={[
                    styles.listRow,
                    { borderBottomColor: colors.border },
                  ]}
                >
                  <MiniCurveThumbnail
                    after={
                      item.finalAfterCurve.length > 0
                        ? item.finalAfterCurve
                        : item.projectedFinalCurve
                    }
                    target={item.targetCurve}
                  />

                  <View style={styles.rowTextCol}>
                    <Text
                      style={[styles.rowTitle, { color: colors.text }]}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text
                      style={[styles.rowMeta, { color: colors.textMuted }]}
                      numberOfLines={1}
                    >
                      {metaLine}
                    </Text>
                  </View>

                  <TouchableOpacity
                    onPress={() => handleExportPdf(item, 'share')}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    accessibilityLabel="Share PDF report"
                    style={styles.iconHitBtn}
                  >
                    <ShareIcon size={16} color={colors.textMuted} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setMenuItem(item)}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                    accessibilityLabel="Report options"
                    style={styles.iconHitBtn}
                  >
                    <MoreHorizontalIcon size={18} color={colors.textMuted} />
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            }

            // SPL Log Row
            const splMeta = `${shortDate} · Min ${item.minDb.toFixed(
              1,
            )} · Max ${item.maxDb.toFixed(1)} · ${item.micName}`;

            return (
              <TouchableOpacity
                key={item.id}
                onPress={() => setMenuItem(item)}
                activeOpacity={0.76}
                style={[styles.listRow, { borderBottomColor: colors.border }]}
              >
                <View
                  style={[
                    styles.thumbBox,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.borderStrong,
                    },
                  ]}
                >
                  <Text style={[styles.splThumbDb, { color: colors.primary }]}>
                    {item.leqDb.toFixed(1)}
                  </Text>
                  <Text
                    style={[styles.splThumbUnit, { color: colors.textMuted }]}
                  >
                    DB{item.weighting}
                  </Text>
                </View>

                <View style={styles.rowTextCol}>
                  <Text
                    style={[styles.rowTitle, { color: colors.text }]}
                    numberOfLines={1}
                  >
                    {item.name}
                  </Text>
                  <Text
                    style={[styles.rowMeta, { color: colors.textMuted }]}
                    numberOfLines={1}
                  >
                    {splMeta}
                  </Text>
                </View>

                <TouchableOpacity
                  onPress={() => handleShareSplLog(item)}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  accessibilityLabel="Share SPL log"
                  style={styles.iconHitBtn}
                >
                  <ShareIcon size={16} color={colors.textMuted} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setMenuItem(item)}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                  accessibilityLabel="SPL log options"
                  style={styles.iconHitBtn}
                >
                  <MoreHorizontalIcon size={18} color={colors.textMuted} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      {/* Overflow Menu Sheet (•••) */}
      <SlideUpSheet
        visible={Boolean(menuItem)}
        title={menuItem?.name ?? 'Options'}
        subtitle={
          menuItem?.kind === 'tuning_report'
            ? 'DSP TUNING REPORT ACTIONS'
            : 'SPL LOG ACTIONS'
        }
        onClose={() => setMenuItem(null)}
      >
        {menuItem ? (
          <View>
            {menuItem.kind === 'tuning_report' ? (
              <>
                <TouchableOpacity
                  onPress={() => {
                    const rep = menuItem;
                    setMenuItem(null);
                    setSelectedReport(rep);
                  }}
                  style={[
                    styles.menuActionRow,
                    { borderBottomColor: colors.border },
                  ]}
                >
                  <Text style={[styles.menuActionText, { color: colors.text }]}>
                    View Full Report
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    const rep = menuItem;
                    setMenuItem(null);
                    handleExportPdf(rep, 'save');
                  }}
                  style={[
                    styles.menuActionRow,
                    { borderBottomColor: colors.border },
                  ]}
                >
                  <Text style={[styles.menuActionText, { color: colors.text }]}>
                    Download PDF
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    const rep = menuItem;
                    setMenuItem(null);
                    handleExportPdf(rep, 'share');
                  }}
                  style={[
                    styles.menuActionRow,
                    { borderBottomColor: colors.border },
                  ]}
                >
                  <Text style={[styles.menuActionText, { color: colors.text }]}>
                    Share PDF
                  </Text>
                </TouchableOpacity>
              </>
            ) : null}

            <TouchableOpacity
              onPress={() => {
                const target = menuItem;
                setMenuItem(null);
                setRenamingItem(target);
                setRenameText(target.name);
              }}
              style={[
                styles.menuActionRow,
                { borderBottomColor: colors.border },
              ]}
            >
              <Text style={[styles.menuActionText, { color: colors.text }]}>
                Rename
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => confirmDelete(menuItem)}
              style={styles.menuActionRowLast}
            >
              <Text style={[styles.menuActionText, { color: colors.danger }]}>
                Delete Permanently
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </SlideUpSheet>

      {/* Complete DSP Report Detail Sheet */}
      <SlideUpSheet
        visible={Boolean(selectedReport)}
        fullHeight
        title={selectedReport?.name ?? 'Tuning Report'}
        subtitle={
          selectedReport
            ? `${selectedReport.targetCurveLabel} · ${selectedReport.finalEqBands.length}-BAND`
            : undefined
        }
        onClose={() => setSelectedReport(null)}
        footer={
          selectedReport ? (
            <View style={styles.modalExportRow}>
              <TouchableOpacity
                onPress={() => handleExportPdf(selectedReport, 'save')}
                style={[
                  styles.modalSecondaryBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.borderStrong,
                  },
                ]}
              >
                <DownloadIcon size={15} color={colors.text} />
                <Text
                  style={[styles.modalSecondaryText, { color: colors.text }]}
                >
                  Download PDF
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => handleExportPdf(selectedReport, 'share')}
                style={[
                  styles.modalPrimaryBtn,
                  { backgroundColor: colors.primary },
                ]}
              >
                <ShareIcon size={15} color={colors.onPrimary} />
                <Text
                  style={[
                    styles.modalPrimaryText,
                    { color: colors.onPrimary },
                  ]}
                >
                  Share PDF
                </Text>
              </TouchableOpacity>
            </View>
          ) : null
        }
      >
        {selectedReport ? (
          <View>
            <FrequencyResponseChart
              height={180}
              borderless
              compactXAxis
              series={[
                {
                  id: 'before',
                  label: 'Before',
                  color: colors.chartBefore,
                  points: selectedReport.initialBeforeCurve,
                  strokeWidth: 1.8,
                },
                {
                  id: 'after',
                  label: selectedReport.usedActualAfterMeasurement
                    ? 'Actual After'
                    : 'Projected After',
                  color: colors.chartAfter,
                  points:
                    selectedReport.finalAfterCurve.length > 0
                      ? selectedReport.finalAfterCurve
                      : selectedReport.projectedFinalCurve,
                  strokeWidth: 2.2,
                },
                {
                  id: 'target',
                  label: 'Target',
                  color: colors.chartTarget,
                  points: selectedReport.targetCurve,
                  dashed: true,
                  strokeWidth: 1.5,
                },
              ]}
            />

            <HairlineDivider spacing={12} />

            {/* Metadata & Polarity Summary */}
            <Text style={[styles.detailMetaLine, { color: colors.textSecondary }]}>
              Mic: {selectedReport.micName}
              {selectedReport.micCalFileName
                ? ` (${selectedReport.micCalFileName})`
                : selectedReport.isSplCalibrated
                ? ' (Offset Calibrated)'
                : ' (Uncalibrated)'}
            </Text>
            <Text style={[styles.detailMetaLine, { color: colors.textSecondary }]}>
              Timing Method:{' '}
              {selectedReport.timeAlignment.method === 'manual'
                ? 'Manual Speaker Distance'
                : 'Acoustic Microphone'}{' '}
              · {Math.max(1, selectedReport.passes.length)} EQ Pass
              {selectedReport.passes.length === 1 ? '' : 'es'}
            </Text>
            {selectedReport.timeAlignment.polarityCheck ? (
              <Text
                style={[
                  styles.detailMetaLine,
                  { color: colors.emerald, fontFamily: FONTS.semiBold },
                ]}
              >
                Sub Polarity:{' '}
                {selectedReport.timeAlignment.polarityCheck.recommendedPhase}° (+
                {selectedReport.timeAlignment.polarityCheck.gainDifferenceDb.toFixed(
                  1,
                )}{' '}
                dB XO sum · 0°:{' '}
                {selectedReport.timeAlignment.polarityCheck.spl0DegDb.toFixed(1)}{' '}
                dB vs 180°:{' '}
                {selectedReport.timeAlignment.polarityCheck.spl180DegDb.toFixed(
                  1,
                )}{' '}
                dB)
              </Text>
            ) : null}

            <HairlineDivider spacing={12} />

            <CrossoverDiagram crossover={selectedReport.crossover} />

            <HairlineDivider spacing={12} />

            <CarCabinDiagram
              channels={selectedReport.timeAlignment.channels}
              hasSubwoofer={selectedReport.hasSubwoofer}
              rearEnabled={selectedReport.timeAlignment.rearEnabled}
              polarityPhase={
                selectedReport.timeAlignment.polarityCheck?.recommendedPhase ??
                null
              }
            />

            <View style={styles.taListBlock}>
              {(
                ['FL', 'FR', 'RL', 'RR', 'SUB'] as SpeakerChannelId[]
              ).map(ch => {
                if (
                  (ch === 'RL' || ch === 'RR') &&
                  !selectedReport.timeAlignment.rearEnabled
                ) {
                  return null;
                }
                if (ch === 'SUB' && !selectedReport.hasSubwoofer) {
                  return null;
                }
                const m = selectedReport.timeAlignment.channels[ch];
                return (
                  <Text
                    key={`det-ta-${ch}`}
                    style={[
                      styles.taDetailText,
                      {
                        color:
                          ch === 'SUB' ? colors.emerald : colors.textSecondary,
                      },
                    ]}
                  >
                    {ch}:{' '}
                    {m
                      ? `${m.delayToAddMs.toFixed(2)} ms · ${formatDistanceFromCm(
                          m.delayToAddCm,
                          unit,
                          1,
                        )}`
                      : '--'}
                  </Text>
                );
              })}
            </View>

            <HairlineDivider spacing={12} />

            <Text
              style={[
                styles.microHeader,
                { color: colors.textMuted, marginBottom: 8 },
              ]}
            >
              HEAD UNIT EQ TABLE ({selectedReport.finalEqBands.length}-BAND)
            </Text>
            <EqBandGrid
              bands={selectedReport.finalEqBands}
              variant="compact_table"
            />
          </View>
        ) : null}
      </SlideUpSheet>

      {/* Rename Modal */}
      <Modal
        visible={Boolean(renamingItem)}
        transparent
        animationType="fade"
        onRequestClose={() => setRenamingItem(null)}
      >
        <View style={styles.renameBackdrop}>
          <View
            style={[
              styles.renameDialog,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.renameTitle, { color: colors.text }]}>
              Rename Entry
            </Text>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              autoFocus
              style={[
                styles.renameInput,
                {
                  color: colors.text,
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.borderStrong,
                },
              ]}
            />
            <View style={styles.renameActions}>
              <TouchableOpacity
                onPress={() => setRenamingItem(null)}
                style={[
                  styles.renameBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.renameBtnText, { color: colors.text }]}>
                  Cancel
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={async () => {
                  if (renamingItem && renameText.trim()) {
                    const trimmed = renameText.trim();
                    await renameHistory(renamingItem.id, trimmed);
                    if (selectedReport?.id === renamingItem.id) {
                      setSelectedReport({ ...selectedReport, name: trimmed });
                    }
                  }
                  setRenamingItem(null);
                }}
                style={[
                  styles.renameBtn,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.primary,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.renameBtnText,
                    { color: colors.onPrimary, fontFamily: FONTS.bold },
                  ]}
                >
                  Save
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  filterWrap: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 8,
  },
  toast: {
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  toastText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  emptyBox: {
    paddingVertical: 48,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  emptyTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 15,
    marginBottom: 6,
  },
  emptySub: {
    fontFamily: FONTS.regular,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 19,
  },
  listRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  thumbBox: {
    width: 52,
    height: 40,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  splThumbDb: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
  splThumbUnit: {
    fontFamily: FONTS.bold,
    fontSize: 8.5,
    letterSpacing: 0.5,
  },
  rowTextCol: {
    flex: 1,
  },
  rowTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 14,
  },
  rowMeta: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  iconHitBtn: {
    width: 38,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuActionRow: {
    minHeight: 50,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  menuActionRowLast: {
    minHeight: 50,
    justifyContent: 'center',
  },
  menuActionText: {
    fontFamily: FONTS.medium,
    fontSize: 14.5,
  },
  detailMetaLine: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    marginBottom: 4,
  },
  taListBlock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 4,
    marginTop: 10,
  },
  taDetailText: {
    width: '50%',
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  modalExportRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalSecondaryBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  modalSecondaryText: {
    fontFamily: FONTS.semiBold,
    fontSize: 13,
  },
  modalPrimaryBtn: {
    flex: 1.15,
    minHeight: 48,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  modalPrimaryText: {
    fontFamily: FONTS.bold,
    fontSize: 13,
  },
  renameBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  renameDialog: {
    width: '100%',
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
  },
  renameTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 16,
    marginBottom: 12,
  },
  renameInput: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontFamily: FONTS.medium,
    fontSize: 14,
  },
  renameActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  renameBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 13.5,
  },
});
