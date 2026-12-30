const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const BASE64_LOOKUP = (() => {
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < BASE64_CHARS.length; i++) {
    table[BASE64_CHARS.charCodeAt(i)] = i;
  }
  return table;
})();

/**
 * Pure runtime-agnostic Base64 -> Float32Array (little-endian IEEE-754) decoder.
 * Works identically in Hermes (iOS/Android) and Node/Jest without external polyfills.
 */
export function decodeBase64ToFloat32(b64: string): Float32Array {
  let cleanLen = b64.length;
  while (cleanLen > 0 && (b64[cleanLen - 1] === '=' || b64.charCodeAt(cleanLen - 1) <= 32)) {
    cleanLen--;
  }
  const byteLength = Math.floor((cleanLen * 3) / 4);
  const alignedBytes = byteLength - (byteLength % 4);
  const bytes = new Uint8Array(alignedBytes);

  let byteIdx = 0;
  let buffer = 0;
  let bitsCollected = 0;

  for (let i = 0; i < cleanLen; i++) {
    const code = b64.charCodeAt(i);
    if (code >= 256) continue;
    const val = BASE64_LOOKUP[code];
    if (val < 0) continue;
    buffer = (buffer << 6) | val;
    bitsCollected += 6;
    if (bitsCollected >= 8) {
      bitsCollected -= 8;
      if (byteIdx < alignedBytes) {
        bytes[byteIdx++] = (buffer >> bitsCollected) & 0xff;
      }
    }
  }

  return new Float32Array(bytes.buffer, 0, alignedBytes / 4);
}

/**
 * Encodes a Float32Array into little-endian IEEE-754 Base64 string.
 */
export function encodeFloat32ToBase64(samples: Float32Array): string {
  const bytes = new Uint8Array(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength,
  );
  return encodeUint8ToBase64(bytes);
}

export function encodeUint8ToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  const parts: string[] = [];
  let chunk = '';

  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;

    chunk += BASE64_CHARS[(triplet >> 18) & 0x3f];
    chunk += BASE64_CHARS[(triplet >> 12) & 0x3f];
    chunk += i + 1 < len ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    chunk += i + 2 < len ? BASE64_CHARS[triplet & 0x3f] : '=';

    if (chunk.length >= 16384) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (chunk.length > 0) {
    parts.push(chunk);
  }
  return parts.join('');
}

export function nextPowerOfTwo(n: number): number {
  if (n <= 1) return 1;
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function createHannWindow(size: number): Float64Array {
  const win = new Float64Array(size);
  if (size <= 1) {
    win.fill(1);
    return win;
  }
  const factor = (2 * Math.PI) / (size - 1);
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos(factor * i));
  }
  return win;
}

export function applyTukeyFadeInPlace(
  samples: Float32Array,
  fadeInSamples: number,
  fadeOutSamples: number,
): void {
  const n = samples.length;
  const inCount = Math.min(fadeInSamples, Math.floor(n / 2));
  const outCount = Math.min(fadeOutSamples, Math.floor(n / 2));

  for (let i = 0; i < inCount; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, inCount)));
    samples[i] *= w;
  }
  for (let i = 0; i < outCount; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, outCount)));
    samples[n - 1 - i] *= w;
  }
}

/**
 * In-place Radix-2 Cooley-Tukey FFT / IFFT.
 * Requires real.length === imag.length === power of 2.
 */
export function fftInPlace(
  real: Float64Array,
  imag: Float64Array,
  inverse = false,
): void {
  const n = real.length;
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0) {
    throw new Error(`FFT size must be a power of 2, received ${n}`);
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  // Butterfly stages
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wLenR = Math.cos(angle);
    const wLenI = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wR = 1.0;
      let wI = 0.0;
      for (let k = 0; k < halfLen; k++) {
        const evenIdx = i + k;
        const oddIdx = evenIdx + halfLen;

        const uR = real[evenIdx];
        const uI = imag[evenIdx];
        const vR = real[oddIdx] * wR - imag[oddIdx] * wI;
        const vI = real[oddIdx] * wI + imag[oddIdx] * wR;

        real[evenIdx] = uR + vR;
        imag[evenIdx] = uI + vI;
        real[oddIdx] = uR - vR;
        imag[oddIdx] = uI - vI;

        const nextWR = wR * wLenR - wI * wLenI;
        wI = wR * wLenI + wI * wLenR;
        wR = nextWR;
      }
    }
  }

  if (inverse) {
    const invN = 1.0 / n;
    for (let i = 0; i < n; i++) {
      real[i] *= invN;
      imag[i] *= invN;
    }
  }
}

const hannCache = new Map<number, { window: Float64Array; coherentGain: number; powerScale: number }>();

function getCachedHann(size: number) {
  let cached = hannCache.get(size);
  if (!cached) {
    const window = createHannWindow(size);
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < size; i++) {
      sum += window[i];
      sumSq += window[i] * window[i];
    }
    cached = {
      window,
      coherentGain: sum / size,
      powerScale: sumSq * size,
    };
    hannCache.set(size, cached);
  }
  return cached;
}

/**
 * Computes single-sided RMS power spectrum (mean-square amplitude per FFT bin)
 * using a Hann window with exact amplitude/energy normalization.
 * A full-scale 1.0 peak sine wave on a bin center produces RMS^2 = 0.5 (-3.01 dBFS).
 */
export function computeSingleSidedPowerSpectrum(
  samples: Float32Array,
  fftSize: number,
): { freqsHz: Float64Array; powerBins: Float64Array } & { binWidthHz?: number } {
  const N = nextPowerOfTwo(fftSize);
  const { window, coherentGain } = getCachedHann(N);
  const real = new Float64Array(N);
  const imag = new Float64Array(N);

  // Remove DC offset on the analysis window
  const copyCount = Math.min(samples.length, N);
  const startOffset = Math.max(0, samples.length - copyCount);
  let mean = 0;
  for (let i = 0; i < copyCount; i++) {
    mean += samples[startOffset + i];
  }
  mean /= Math.max(1, copyCount);

  for (let i = 0; i < copyCount; i++) {
    real[i] = (samples[startOffset + i] - mean) * window[i];
  }

  fftInPlace(real, imag, false);

  const numBins = (N >> 1) + 1;
  const powerBins = new Float64Array(numBins);
  // Coherent gain normalization: for bin k (0 < k < N/2), single-sided RMS^2 = 2 * |X[k]|^2 / (N * CG)^2
  const denom = N * coherentGain;
  const invDenomSq = 1.0 / (denom * denom);

  powerBins[0] = (real[0] * real[0] + imag[0] * imag[0]) * invDenomSq;
  for (let k = 1; k < numBins - 1; k++) {
    const magSq = real[k] * real[k] + imag[k] * imag[k];
    powerBins[k] = 2.0 * magSq * invDenomSq;
  }
  const nyq = numBins - 1;
  powerBins[nyq] = (real[nyq] * real[nyq] + imag[nyq] * imag[nyq]) * invDenomSq;

  return {
    freqsHz: new Float64Array(0), // populated by caller with sampleRate if needed
    powerBins,
  };
}

export function buildFftFrequencies(fftSize: number, sampleRate: number): Float64Array {
  const numBins = (fftSize >> 1) + 1;
  const freqs = new Float64Array(numBins);
  const df = sampleRate / fftSize;
  for (let k = 0; k < numBins; k++) {
    freqs[k] = k * df;
  }
  return freqs;
}
