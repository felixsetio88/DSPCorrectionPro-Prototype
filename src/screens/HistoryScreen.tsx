import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CarCabinDiagram } from '../components/CarCabinDiagram';
import { CrossoverDiagram } from '../components/CrossoverDiagram';
import { FrequencyResponseChart } from '../components/FrequencyResponseChart';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import { useApp } from '../context/AppContext';
import { DSPAudioEngine } from '../native/DSPAudioEngine';
import { generateTuningReportPdfBase64 } from '../services/pdfGenerator';
import { FONTS } from '../theme';
import { HistoryItem, TuningReport } from '../types';

type FilterKind = 'all' | 'tuning_report' | 'spl_reading';

export const HistoryScreen: React.FC = () => {
  const { colors, historyItems, renameHistory, removeHistory } = useApp();

  const [filter, setFilter] = useState<FilterKind>('all');
  const [selectedReport, setSelectedReport] = useState<TuningReport | null>(
    null,
  );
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
      const { pdfBase64 } = generateTuningReportPdfBase64(report);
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

  const confirmDelete = (item: HistoryItem) => {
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

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader
        title="Tuning & SPL History"
        subtitle={`${historyItems.length} saved`}
      />

      <View style={styles.filterRow}>
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'tuning_report', label: 'DSP Reports' },
            { id: 'spl_reading', label: 'SPL Logs' },
          ] as Array<{ id: FilterKind; label: string }>
        ).map(f => {
          const sel = filter === f.id;
          return (
            <TouchableOpacity
              key={f.id}
              onPress={() => setFilter(f.id)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: sel ? colors.primary : colors.surface,
                  borderColor: sel ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.filterText,
                  { color: sel ? '#04120E' : colors.textSecondary },
                ]}
              >
                {f.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {exportStatus ? (
        <View
          style={[
            styles.toast,
            { backgroundColor: colors.successBg, borderColor: colors.success },
          ]}
        >
          <Text style={[styles.toastText, { color: colors.success }]}>
            {exportStatus}
          </Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {visibleItems.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: colors.text }]}>
              No Saved Measurements Yet
            </Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              Completed Auto-Setup reports and saved SPL readings appear here automatically.
            </Text>
          </View>
        ) : (
          visibleItems.map(item => {
            const dateStr = new Date(item.createdAt).toLocaleString();

            if (item.kind === 'tuning_report') {
              return (
                <View
                  key={item.id}
                  style={[
                    styles.itemCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <View style={styles.cardTitleCol}>
                      <Text
                        style={[styles.itemName, { color: colors.text }]}
                        numberOfLines={1}
                      >
                        {item.name}
                      </Text>
                      <Text
                        style={[styles.itemMeta, { color: colors.textMuted }]}
                      >
                        {dateStr} • {item.targetCurveLabel} •{' '}
                        {item.finalEqBands.length}-Band EQ
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.typeTag,
                        { backgroundColor: colors.primaryMuted },
                      ]}
                    >
                      <Text
                        style={[styles.typeTagText, { color: colors.primary }]}
                      >
                        DSP REPORT
                      </Text>
                    </View>
                  </View>

                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      onPress={() => setSelectedReport(item)}
                      style={[
                        styles.smallBtn,
                        {
                          backgroundColor: colors.primary,
                          borderColor: colors.primary,
                        },
                      ]}
                    >
                      <Text style={styles.smallBtnPrimaryText}>View</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => handleExportPdf(item, 'save')}
                      style={[
                        styles.smallBtn,
                        {
                          backgroundColor: colors.surfaceMuted,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.smallBtnText, { color: colors.text }]}
                      >
                        PDF
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => handleExportPdf(item, 'share')}
                      style={[
                        styles.smallBtn,
                        {
                          backgroundColor: colors.surfaceMuted,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.smallBtnText,
                          { color: colors.accentBlue },
                        ]}
                      >
                        Share
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => {
                        setRenamingItem(item);
                        setRenameText(item.name);
                      }}
                      style={[
                        styles.smallBtn,
                        {
                          backgroundColor: colors.surfaceMuted,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.smallBtnText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Rename
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => confirmDelete(item)}
                      style={[
                        styles.smallBtn,
                        {
                          backgroundColor: colors.dangerBg,
                          borderColor: colors.danger,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.smallBtnText, { color: colors.danger }]}
                      >
                        Del
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            }

            // SPL Saved Reading Card
            return (
              <View
                key={item.id}
                style={[
                  styles.itemCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View style={styles.cardTitleCol}>
                    <Text
                      style={[styles.itemName, { color: colors.text }]}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text style={[styles.itemMeta, { color: colors.textMuted }]}>
                      {dateStr} • {item.micName}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.typeTag,
                      { backgroundColor: colors.surfaceMuted },
                    ]}
                  >
                    <Text
                      style={[styles.typeTagText, { color: colors.accentBlue }]}
                    >
                      SPL dB{item.weighting}
                    </Text>
                  </View>
                </View>

                <View style={styles.splSummaryRow}>
                  <Text style={[styles.splStat, { color: colors.text }]}>
                    Now: {item.currentDb.toFixed(1)} dB
                  </Text>
                  <Text style={[styles.splStat, { color: colors.primary }]}>
                    Leq: {item.leqDb.toFixed(1)} dB
                  </Text>
                  <Text style={[styles.splStat, { color: colors.textSecondary }]}>
                    Min: {item.minDb.toFixed(1)}
                  </Text>
                  <Text style={[styles.splStat, { color: colors.warning }]}>
                    Max: {item.maxDb.toFixed(1)}
                  </Text>
                </View>

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    onPress={() => {
                      setRenamingItem(item);
                      setRenameText(item.name);
                    }}
                    style={[
                      styles.smallBtn,
                      {
                        backgroundColor: colors.surfaceMuted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.smallBtnText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Rename
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => confirmDelete(item)}
                    style={[
                      styles.smallBtn,
                      {
                        backgroundColor: colors.dangerBg,
                        borderColor: colors.danger,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.smallBtnText, { color: colors.danger }]}
                    >
                      Delete
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Full Report Detail Modal */}
      <SlideUpSheet
        visible={Boolean(selectedReport)}
        title={selectedReport?.name ?? 'Tuning Report'}
        onClose={() => setSelectedReport(null)}
      >
        {selectedReport ? (
          <View style={styles.detailStack}>
            <View
              style={[
                styles.eqTableCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  gap: 4,
                },
              ]}
            >
              <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                Target: {selectedReport.targetCurveLabel} •{' '}
                {Math.max(1, selectedReport.passes.length)} EQ Pass
                {selectedReport.passes.length === 1 ? '' : 'es'}
              </Text>
              <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                Mic: {selectedReport.micName}
                {selectedReport.micCalFileName
                  ? ` (Cal: ${selectedReport.micCalFileName})`
                  : selectedReport.isSplCalibrated
                  ? ' (SPL Offset Calibrated)'
                  : ' (Uncalibrated)'}
              </Text>
              <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                Timing Method:{' '}
                {selectedReport.timeAlignment.method === 'manual'
                  ? 'Manual Distance (cm)'
                  : 'Acoustic Microphone'}
              </Text>
              {selectedReport.timeAlignment.polarityCheck ? (
                <Text
                  style={[
                    styles.splStat,
                    { color: colors.primary, marginTop: 3 },
                  ]}
                >
                  Sub Polarity:{' '}
                  {selectedReport.timeAlignment.polarityCheck.recommendedPhase}°
                  (+
                  {selectedReport.timeAlignment.polarityCheck.gainDifferenceDb.toFixed(
                    1,
                  )}{' '}
                  dB XO sum • 0°:{' '}
                  {selectedReport.timeAlignment.polarityCheck.spl0DegDb.toFixed(
                    1,
                  )}{' '}
                  dB vs 180°:{' '}
                  {selectedReport.timeAlignment.polarityCheck.spl180DegDb.toFixed(
                    1,
                  )}{' '}
                  dB)
                </Text>
              ) : null}
            </View>

            <FrequencyResponseChart
              height={210}
              series={[
                {
                  id: 'before',
                  label: 'Before',
                  color: colors.chartBefore,
                  points: selectedReport.initialBeforeCurve,
                },
                {
                  id: 'target',
                  label: 'Target',
                  color: colors.chartTarget,
                  points: selectedReport.targetCurve,
                  dashed: true,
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
                  strokeWidth: 2.3,
                },
              ]}
            />

            <CrossoverDiagram crossover={selectedReport.crossover} />

            <CarCabinDiagram
              channels={selectedReport.timeAlignment.channels}
              hasSubwoofer={selectedReport.hasSubwoofer}
              rearEnabled={selectedReport.timeAlignment.rearEnabled}
            />

            <View
              style={[
                styles.eqTableCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.eqTableTitle, { color: colors.text }]}>
                Head Unit EQ Settings ({selectedReport.finalEqBands.length}-Band)
              </Text>
              <View style={styles.eqGrid}>
                {selectedReport.finalEqBands.map(b => (
                  <View
                    key={`hist-eq-${b.freqHz}`}
                    style={[
                      styles.eqCell,
                      {
                        backgroundColor: colors.surfaceMuted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.eqFreqText, { color: colors.textSecondary }]}
                    >
                      {b.freqHz >= 1000 ? `${b.freqHz / 1000}k` : b.freqHz} Hz
                    </Text>
                    <Text
                      style={[
                        styles.eqGainText,
                        {
                          color:
                            b.gainDb > 0.05
                              ? colors.primary
                              : b.gainDb < -0.05
                              ? colors.danger
                              : colors.text,
                        },
                      ]}
                    >
                      {b.gainDb > 0 ? `+${b.gainDb.toFixed(1)}` : b.gainDb.toFixed(1)} dB
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.modalExportRow}>
              <TouchableOpacity
                onPress={() => handleExportPdf(selectedReport, 'save')}
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.modalBtnPrimaryText}>Download PDF</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleExportPdf(selectedReport, 'share')}
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.accentBlue },
                ]}
              >
                <Text style={styles.modalBtnPrimaryText}>Share PDF</Text>
              </TouchableOpacity>
            </View>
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
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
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
                  backgroundColor: colors.surfaceMuted,
                  borderColor: colors.border,
                },
              ]}
            />
            <View style={styles.renameActions}>
              <TouchableOpacity
                onPress={() => setRenamingItem(null)}
                style={[
                  styles.renameBtn,
                  {
                    backgroundColor: colors.surfaceMuted,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.smallBtnText, { color: colors.text }]}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={async () => {
                  if (renamingItem && renameText.trim()) {
                    await renameHistory(renamingItem.id, renameText.trim());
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
                <Text style={styles.smallBtnPrimaryText}>Save</Text>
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
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 8,
  },
  filterChip: {
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  filterText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  toast: {
    marginHorizontal: 14,
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  toastText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
  },
  listContent: {
    padding: 14,
    gap: 11,
    paddingBottom: 28,
  },
  emptyCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    marginTop: 24,
  },
  emptyTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 15,
    marginBottom: 4,
  },
  emptySub: {
    fontFamily: FONTS.regular,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  itemCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  cardTitleCol: {
    flex: 1,
  },
  itemName: {
    fontFamily: FONTS.semiBold,
    fontSize: 14.5,
  },
  itemMeta: {
    fontFamily: FONTS.regular,
    fontSize: 11,
    marginTop: 1,
  },
  typeTag: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  typeTagText: {
    fontFamily: FONTS.bold,
    fontSize: 10,
  },
  splSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  splStat: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  smallBtn: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  smallBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 11.5,
  },
  smallBtnPrimaryText: {
    fontFamily: FONTS.bold,
    fontSize: 11.5,
    color: '#04120E',
  },
  detailStack: {
    gap: 12,
  },
  eqTableCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  eqTableTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 13,
    marginBottom: 8,
  },
  eqGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  eqCell: {
    width: '31%',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  eqFreqText: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
  },
  eqGainText: {
    fontFamily: FONTS.bold,
    fontSize: 12.5,
  },
  modalExportRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  modalBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalBtnPrimaryText: {
    fontFamily: FONTS.bold,
    fontSize: 13,
    color: '#04120E',
  },
  renameBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  renameDialog: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  renameTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 15,
  },
  renameInput: {
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: FONTS.medium,
    fontSize: 13.5,
  },
  renameActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  renameBtn: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
