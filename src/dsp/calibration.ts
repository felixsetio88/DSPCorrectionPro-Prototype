import { CalibrationPoint } from '../types';

export interface ParsedCalibrationData {
  points: CalibrationPoint[];
  fileSensitivityDb: number | null;
}

/**
 * Parses real-world microphone calibration files (.cal or .txt), supporting:
 * - REW / miniDSP UMIK-1 / UMIK-2 ("Sens Factor =-X.XXdB" header + Freq SPL Phase columns)
 * - Dayton Audio iMM-6 / Cross-Spectrum Labs / Sonarworks 2- or 3-column whitespace/CSV files
 */
export function parseCalibrationFile(rawContent: string): ParsedCalibrationData {
  const lines = rawContent.split(/\r?\n/);
  let fileSensitivityDb: number | null = null;
  const mapByFreq = new Map<number, number>();

  const sensRegex = /sens\s*factor\s*=\s*([+-]?\d+(?:\.\d+)?)\s*db/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const sensMatch = line.match(sensRegex);
    if (sensMatch) {
      const parsedSens = parseFloat(sensMatch[1]);
      if (Number.isFinite(parsedSens)) {
        fileSensitivityDb = parsedSens;
      }
      continue;
    }

    // Skip comment or text header lines
    const firstChar = line[0];
    if (
      firstChar === '*' ||
      firstChar === '#' ||
      firstChar === ';' ||
      firstChar === '"' ||
      firstChar === '/'
    ) {
      continue;
    }

    const tokens = line.split(/[\s,;]+/).filter(Boolean);
    if (tokens.length < 2) continue;

    const freqHz = Number(tokens[0]);
    const offsetDb = Number(tokens[1]);

    if (
      Number.isFinite(freqHz) &&
      Number.isFinite(offsetDb) &&
      freqHz >= 5 &&
      freqHz <= 48000 &&
      offsetDb >= -50 &&
      offsetDb <= 50
    ) {
      mapByFreq.set(freqHz, offsetDb);
    }
  }

  if (mapByFreq.size < 2) {
    throw new Error(
      'Invalid calibration file: could not find at least 2 valid [Frequency_Hz, dB] calibration points.',
    );
  }

  const points: CalibrationPoint[] = Array.from(mapByFreq.entries())
    .map(([freqHz, offsetDb]) => ({ freqHz, offsetDb }))
    .sort((a, b) => a.freqHz - b.freqHz);

  return {
    points,
    fileSensitivityDb,
  };
}

/**
 * Evaluates the microphone sensitivity deviation (in dB) at freqHz using log-frequency interpolation.
 * To correct a raw microphone reading, subtract this deviation:
 *   correctedDb = rawDb - interpolateMicSensitivityDb(points, freqHz)
 */
export function interpolateMicSensitivityDb(
  points: CalibrationPoint[] | undefined | null,
  freqHz: number,
): number {
  if (!points || points.length === 0 || freqHz <= 0) {
    return 0;
  }
  if (points.length === 1 || freqHz <= points[0].freqHz) {
    return points[0].offsetDb;
  }
  const last = points[points.length - 1];
  if (freqHz >= last.freqHz) {
    return last.offsetDb;
  }

  // Binary search in sorted calibration points
  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].freqHz <= freqHz) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const p0 = points[lo];
  const p1 = points[hi];
  const logF = Math.log10(freqHz);
  const log0 = Math.log10(p0.freqHz);
  const log1 = Math.log10(p1.freqHz);
  const span = log1 - log0;
  if (span <= 1e-12) return p0.offsetDb;

  const t = (logF - log0) / span;
  return p0.offsetDb + t * (p1.offsetDb - p0.offsetDb);
}

/**
 * Applies microphone frequency-response correction to a measured dB value at freqHz.
 */
export function applyMicCalibrationToDb(
  rawDb: number,
  freqHz: number,
  points: CalibrationPoint[] | undefined | null,
): number {
  return rawDb - interpolateMicSensitivityDb(points, freqHz);
}
