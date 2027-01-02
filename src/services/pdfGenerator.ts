import { encodeUint8ToBase64 } from '../dsp/fft';
import {
  DistanceUnit,
  FrequencyCurvePoint,
  SpeakerChannelId,
  TuningReport,
} from '../types';

function formatPdfDistance(cm: number, unit: DistanceUnit): string {
  if (unit === 'in') {
    return `${(cm / 2.54).toFixed(1)} in`;
  }
  return `${cm.toFixed(1)} cm`;
}

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, (ch) => {
      if (ch === '°') return ' deg';
      if (ch === '±') return '+/-';
      if (ch === '→') return '->';
      if (ch === '—' || ch === '–') return '-';
      return ' ';
    })
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatFreqLabel(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(2).replace(/\.?0+$/, '')}k`;
  }
  return Number.isInteger(hz) ? `${hz}` : `${hz.toFixed(1)}`;
}

class PdfPageBuilder {
  private ops: string[] = [];

  setFillRgb(r: number, g: number, b: number): void {
    this.ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
  }

  setStrokeRgb(r: number, g: number, b: number): void {
    this.ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
  }

  setLineWidth(w: number): void {
    this.ops.push(`${w.toFixed(2)} w`);
  }

  setDash(pattern: number[], phase = 0): void {
    this.ops.push(`[${pattern.join(' ')}] ${phase} d`);
  }

  fillRect(x: number, yTop: number, w: number, h: number, pageH = 842): void {
    const yPdf = pageH - yTop - h;
    this.ops.push(`${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  strokeRect(x: number, yTop: number, w: number, h: number, pageH = 842): void {
    const yPdf = pageH - yTop - h;
    this.ops.push(`${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  }

  line(x1: number, y1Top: number, x2: number, y2Top: number, pageH = 842): void {
    this.ops.push(
      `${x1.toFixed(2)} ${(pageH - y1Top).toFixed(2)} m ${x2.toFixed(2)} ${(
        pageH - y2Top
      ).toFixed(2)} l S`,
    );
  }

  polyline(points: Array<{ x: number; yTop: number }>, pageH = 842): void {
    if (points.length < 2) return;
    const cmds: string[] = [
      `${points[0].x.toFixed(2)} ${(pageH - points[0].yTop).toFixed(2)} m`,
    ];
    for (let i = 1; i < points.length; i++) {
      cmds.push(`${points[i].x.toFixed(2)} ${(pageH - points[i].yTop).toFixed(2)} l`);
    }
    cmds.push('S');
    this.ops.push(cmds.join(' '));
  }

  text(
    str: string,
    x: number,
    yTop: number,
    fontSize = 10,
    bold = false,
    pageH = 842,
  ): void {
    const fontKey = bold ? '/F2' : '/F1';
    const yPdf = pageH - yTop;
    this.ops.push(
      `BT ${fontKey} ${fontSize.toFixed(1)} Tf ${x.toFixed(2)} ${yPdf.toFixed(
        2,
      )} Td (${escapePdfText(str)}) Tj ET`,
    );
  }

  buildStream(): string {
    return this.ops.join('\n');
  }
}

function drawFrequencyChartOnPdf(
  page: PdfPageBuilder,
  x: number,
  yTop: number,
  w: number,
  h: number,
  before: FrequencyCurvePoint[],
  after: FrequencyCurvePoint[],
  target: FrequencyCurvePoint[],
  afterLabel: string,
): void {
  // Chart background
  page.setFillRgb(0.07, 0.09, 0.13);
  page.fillRect(x, yTop, w, h);
  page.setStrokeRgb(0.22, 0.27, 0.35);
  page.setLineWidth(0.8);
  page.strokeRect(x, yTop, w, h);

  const padL = 34;
  const padR = 14;
  const padT = 22;
  const padB = 22;
  const plotX = x + padL;
  const plotY = yTop + padT;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const allVals = [...before, ...after, ...target].map(p => p.db);
  const rawMin = allVals.length > 0 ? Math.min(...allVals) : 45;
  const rawMax = allVals.length > 0 ? Math.max(...allVals) : 95;
  const minDb = Math.floor((rawMin - 4) / 5) * 5;
  const maxDb = Math.max(minDb + 20, Math.ceil((rawMax + 4) / 5) * 5);

  const mapX = (f: number) => {
    const clamped = Math.max(20, Math.min(20000, f));
    return plotX + ((Math.log10(clamped) - Math.log10(20)) / 3.0) * plotW;
  };
  const mapY = (db: number) => {
    const clamped = Math.max(minDb, Math.min(maxDb, db));
    return plotY + plotH - ((clamped - minDb) / (maxDb - minDb)) * plotH;
  };

  // Horizontal dB gridlines
  page.setStrokeRgb(0.16, 0.2, 0.27);
  page.setLineWidth(0.5);
  page.setFillRgb(0.65, 0.71, 0.8);
  for (let db = minDb; db <= maxDb; db += 5) {
    const gy = mapY(db);
    page.line(plotX, gy, plotX + plotW, gy);
    if ((db - minDb) % 10 === 0) {
      page.text(`${db}`, x + 6, gy + 3, 7.5, false);
    }
  }

  // Vertical log-Hz gridlines
  const gridFreqs = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  for (const gf of gridFreqs) {
    const gx = mapX(gf);
    page.line(gx, plotY, gx, plotY + plotH);
    page.text(formatFreqLabel(gf), gx - 7, plotY + plotH + 12, 7.5, false);
  }

  // Legend in top bar
  page.setFillRgb(0.95, 0.42, 0.35);
  page.text('Before', plotX + 4, yTop + 14, 8, true);
  page.setFillRgb(0.98, 0.76, 0.22);
  page.text('Target', plotX + 52, yTop + 14, 8, true);
  page.setFillRgb(0.16, 0.84, 0.62);
  page.text(afterLabel, plotX + 98, yTop + 14, 8, true);

  // Target Curve (amber dashed)
  if (target.length >= 2) {
    page.setStrokeRgb(0.98, 0.76, 0.22);
    page.setLineWidth(1.3);
    page.setDash([4, 3], 0);
    page.polyline(target.map(p => ({ x: mapX(p.freqHz), yTop: mapY(p.db) })));
    page.setDash([], 0);
  }

  // Before Curve (coral red)
  if (before.length >= 2) {
    page.setStrokeRgb(0.95, 0.42, 0.35);
    page.setLineWidth(1.3);
    page.polyline(before.map(p => ({ x: mapX(p.freqHz), yTop: mapY(p.db) })));
  }

  // Final After Curve (emerald green)
  if (after.length >= 2) {
    page.setStrokeRgb(0.16, 0.84, 0.62);
    page.setLineWidth(1.8);
    page.polyline(after.map(p => ({ x: mapX(p.freqHz), yTop: mapY(p.db) })));
  }
}

/**
 * Generates an authentic, multi-section ISO-32000 PDF 1.4 tuning report from real measured data
 * and returns Base64-encoded PDF bytes.
 */
export function generateTuningReportPdfBase64(
  report: TuningReport,
  distanceUnit: DistanceUnit = 'cm',
): {
  pdfBase64: string;
  rawPdfString: string;
} {
  const pages: PdfPageBuilder[] = [];
  const p1 = new PdfPageBuilder();
  pages.push(p1);

  // Header Banner
  p1.setFillRgb(0.06, 0.09, 0.14);
  p1.fillRect(0, 0, 595, 76);
  p1.setFillRgb(0.16, 0.84, 0.62);
  p1.fillRect(0, 74, 595, 3);

  p1.setFillRgb(1, 1, 1);
  p1.text('DSPCorrectionPro - Acoustic Tuning Report', 36, 30, 16, true);
  p1.setFillRgb(0.75, 0.82, 0.9);
  const dateStr = new Date(report.createdAt).toLocaleString();
  const safeReportName =
    report.name.length > 36 ? `${report.name.slice(0, 33)}...` : report.name;
  const headerLine1 = `${safeReportName}   |   ${dateStr}   |   Target: ${report.targetCurveLabel}`;
  p1.text(headerLine1.slice(0, 108), 36, 50, 9.2, false);

  const calSummary = report.micCalFileName
    ? ` (Cal: ${report.micCalFileName})`
    : report.isSplCalibrated
    ? ' (SPL Offset Calibrated)'
    : ' (Uncalibrated response)';
  const headerLine2 = `Mic: ${report.micName}${calSummary}   |   Subwoofer: ${
    report.hasSubwoofer ? 'Installed' : 'None'
  }`;
  p1.text(headerLine2.slice(0, 118), 36, 64, 8.5, false);

  // Section 1: Frequency Response Graph (Before vs After vs Target)
  p1.setFillRgb(0.1, 0.13, 0.18);
  p1.text('1. Measured Frequency Response (20 Hz - 20 kHz)', 36, 98, 11.5, true);

  const afterCurve =
    report.finalAfterCurve.length > 0
      ? report.finalAfterCurve
      : report.projectedFinalCurve;
  const afterLabel = report.usedActualAfterMeasurement
    ? 'Actual After (Re-measured)'
    : 'Projected After EQ';

  drawFrequencyChartOnPdf(
    p1,
    36,
    108,
    523,
    195,
    report.initialBeforeCurve,
    afterCurve,
    report.targetCurve,
    afterLabel,
  );

  // Section 2: Crossover & Time Alignment side-by-side cards
  const cardTop = 320;
  // Crossover Box
  p1.setFillRgb(0.95, 0.97, 0.99);
  p1.fillRect(36, cardTop, 252, 132);
  p1.setStrokeRgb(0.82, 0.86, 0.91);
  p1.setLineWidth(0.8);
  p1.strokeRect(36, cardTop, 252, 132);

  p1.setFillRgb(0.08, 0.12, 0.18);
  p1.text('2. Recommended Crossovers', 48, cardTop + 20, 11, true);
  p1.setFillRgb(0.2, 0.25, 0.32);
  p1.text(
    `Front / Rear Door HPF: ${report.crossover.frontRearHpfHz} Hz @ ${report.crossover.frontRearSlopeDbOct} dB/oct`,
    48,
    cardTop + 44,
    9.5,
    true,
  );
  if (report.crossover.hasSubwoofer && report.crossover.subLpfHz) {
    p1.text(
      `Subwoofer LPF: ${report.crossover.subLpfHz} Hz @ ${report.crossover.subSlopeDbOct} dB/oct`,
      48,
      cardTop + 64,
      9.5,
      true,
    );
  } else {
    p1.text('Subwoofer LPF: N/A (No Subwoofer)', 48, cardTop + 64, 9.5, false);
  }

  if (report.timeAlignment.polarityCheck) {
    const pol = report.timeAlignment.polarityCheck;
    p1.setFillRgb(0.06, 0.48, 0.36);
    p1.text(
      `Sub Polarity: ${pol.recommendedPhase} deg (+${pol.gainDifferenceDb.toFixed(
        1,
      )} dB XO sum)`,
      48,
      cardTop + 88,
      9,
      true,
    );
    p1.setFillRgb(0.35, 0.4, 0.48);
    p1.text(
      `(0 deg: ${pol.spl0DegDb.toFixed(1)} dB vs 180 deg: ${pol.spl180DegDb.toFixed(1)} dB)`,
      48,
      cardTop + 104,
      8,
      false,
    );
  }

  // Time Alignment Box
  p1.setFillRgb(0.95, 0.97, 0.99);
  p1.fillRect(304, cardTop, 255, 132);
  p1.strokeRect(304, cardTop, 255, 132);

  p1.setFillRgb(0.08, 0.12, 0.18);
  p1.text(
    `3. Time Alignment (${
      report.timeAlignment.method === 'manual' ? 'Manual Distance' : 'Acoustic Mic'
    })`,
    316,
    cardTop + 20,
    11,
    true,
  );

  const channelOrder: SpeakerChannelId[] = ['FL', 'FR', 'RL', 'RR', 'SUB'];
  const channelNames: Record<SpeakerChannelId, string> = {
    FL: 'Front Left (FL)',
    FR: 'Front Right (FR)',
    RL: 'Rear Left (RL)',
    RR: 'Rear Right (RR)',
    SUB: 'Subwoofer (SUB)',
  };

  let taRowY = cardTop + 40;
  for (const ch of channelOrder) {
    const m = report.timeAlignment.channels[ch];
    if (!m) continue;
    p1.setFillRgb(0.15, 0.2, 0.28);
    p1.text(channelNames[ch], 316, taRowY, 8.8, true);
    p1.setFillRgb(0.05, 0.45, 0.34);
    p1.text(
      `+${m.delayToAddMs.toFixed(2)} ms  (${formatPdfDistance(
        m.delayToAddCm,
        distanceUnit,
      )})`,
      425,
      taRowY,
      8.8,
      true,
    );
    taRowY += 17;
  }

  // Section 4: Head-Unit Equalizer Settings Table
  const passCount = Math.max(1, report.passes.length);
  p1.setFillRgb(0.08, 0.12, 0.18);
  p1.text(
    `4. Head Unit Equalizer Settings (${report.finalEqBands.length}-Band, ${passCount} Measurement Pass${
      passCount === 1 ? '' : 'es'
    })`,
    36,
    474,
    11.5,
    true,
  );

  // Render EQ bands in clean 2-column or 3-column grid so even 31-band fits cleanly on Page 1!
  const bands = report.finalEqBands;
  const cols = bands.length > 16 ? 3 : 2;
  const colWidth = Math.floor(523 / cols);
  const rowsPerCol = Math.ceil(bands.length / cols);

  const tableTop = 486;
  const rowH = Math.min(18, Math.floor(315 / Math.max(1, rowsPerCol + 1)));

  for (let c = 0; c < cols; c++) {
    const cx = 36 + c * colWidth;
    p1.setFillRgb(0.1, 0.14, 0.2);
    p1.fillRect(cx, tableTop, colWidth - 6, rowH);
    p1.setFillRgb(1, 1, 1);
    p1.text('Band / Freq', cx + 8, tableTop + rowH - 5, 8.2, true);
    p1.text('EQ Gain (dB)', cx + colWidth - 78, tableTop + rowH - 5, 8.2, true);
  }

  for (let idx = 0; idx < bands.length; idx++) {
    const col = Math.floor(idx / rowsPerCol);
    const row = idx % rowsPerCol;
    const cx = 36 + col * colWidth;
    const ry = tableTop + (row + 1) * rowH;

    p1.setFillRgb(row % 2 === 0 ? 0.96 : 0.92, row % 2 === 0 ? 0.97 : 0.94, 0.99);
    p1.fillRect(cx, ry, colWidth - 6, rowH);

    const b = bands[idx];
    p1.setFillRgb(0.14, 0.18, 0.24);
    p1.text(
      `#${idx + 1}  ${formatFreqLabel(b.freqHz)} Hz`,
      cx + 8,
      ry + rowH - 5,
      8.2,
      false,
    );

    const sign = b.gainDb > 0 ? '+' : '';
    if (b.gainDb > 0.05) {
      p1.setFillRgb(0.05, 0.5, 0.35);
    } else if (b.gainDb < -0.05) {
      p1.setFillRgb(0.78, 0.24, 0.2);
    } else {
      p1.setFillRgb(0.35, 0.4, 0.46);
    }
    p1.text(
      `${sign}${b.gainDb.toFixed(1)} dB`,
      cx + colWidth - 68,
      ry + rowH - 5,
      8.4,
      true,
    );
  }

  // Footer
  p1.setFillRgb(0.45, 0.5, 0.58);
  p1.text(
    'Generated by DSPCorrectionPro from real acoustic microphone capture & DSP analysis.',
    36,
    822,
    8,
    false,
  );

  // Assemble valid ISO-32000 PDF 1.4 document
  const objects: string[] = [];
  // Obj 1: Catalog
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  // Obj 3 & 4: Standard Type1 Helvetica Regular & Bold
  const fontRegularObjId = 3;
  const fontBoldObjId = 4;

  const pageObjIds: number[] = [];
  let nextId = 5;

  const pageAndStreamEntries: Array<{ id: number; body: string }> = [];
  for (const pg of pages) {
    const streamContent = pg.buildStream();
    const contentObjId = nextId++;
    const pageObjId = nextId++;
    pageObjIds.push(pageObjId);

    pageAndStreamEntries.push({
      id: contentObjId,
      body: `${contentObjId} 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj`,
    });
    pageAndStreamEntries.push({
      id: pageObjId,
      body: `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegularObjId} 0 R /F2 ${fontBoldObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj`,
    });
  }

  // Obj 2: Pages
  const kidsRefs = pageObjIds.map(id => `${id} 0 R`).join(' ');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageObjIds.length} >>\nendobj`,
  );
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  );
  objects.push(
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj',
  );
  for (const entry of pageAndStreamEntries) {
    objects.push(entry.body);
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0]; // index 0 free entry

  for (const objStr of objects) {
    offsets.push(pdf.length);
    pdf += objStr + '\n';
  }

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    const offStr = String(offsets[i]).padStart(10, '0');
    pdf += `${offStr} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }

  return {
    pdfBase64: encodeUint8ToBase64(bytes),
    rawPdfString: pdf,
  };
}
