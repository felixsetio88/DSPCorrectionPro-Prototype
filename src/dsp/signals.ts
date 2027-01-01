import { applyTukeyFadeInPlace } from './fft';

export interface StereoPairTimingStimulus {
  left: Float32Array;
  right: Float32Array;
  referenceChirp: Float32Array;
  leftStartSample: number;
  rightStartSample: number;
  sampleRate: number;
}

export interface SubTimingStimulus {
  left: Float32Array;
  right: Float32Array;
  anchorChirp: Float32Array;
  subBurst: Float32Array;
  anchorStartSample: number;
  subStartSample: number;
  sampleRate: number;
}

export interface SweepStimulus {
  sweep: Float32Array;
  inverseFilter: Float32Array;
  sampleRate: number;
  fStartHz: number;
  fEndHz: number;
  durationSec: number;
  amplitude: number;
}

/**
 * Synthesizes a band-limited linear chirp from f0Hz to f1Hz with smooth Tukey fade-in/fade-out.
 */
export function generateBandChirp(
  sampleRate: number,
  durationSec: number,
  f0Hz: number,
  f1Hz: number,
  amplitude = 0.85,
): Float32Array {
  const n = Math.max(64, Math.round(sampleRate * durationSec));
  const out = new Float32Array(n);
  const k = (f1Hz - f0Hz) / durationSec;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (f0Hz * t + 0.5 * k * t * t);
    out[i] = Math.sin(phase) * amplitude;
  }

  const fade = Math.max(16, Math.round(n * 0.12));
  applyTukeyFadeInPlace(out, fade, fade);
  return out;
}

/**
 * Generates a single uninterrupted stereo stimulus to measure Left and Right speakers
 * (FL + FR, or RL + RR) in one continuous stream with zero inter-channel OS startup jitter.
 */
export function generateHighFreqTimingPairStimulus(
  sampleRate: number,
): StereoPairTimingStimulus {
  // 110 ms high-frequency chirp (1.6 kHz -> 9.6 kHz) gives sharp autocorrelation peak < 0.05 ms wide
  const chirp = generateBandChirp(sampleRate, 0.11, 1600, 9600, 0.85);
  const gapSamples = Math.round(sampleRate * 0.42); // 420 ms cabin reverberation decay gap
  const tailSamples = Math.round(sampleRate * 0.18);

  const leftStartSample = 0;
  const rightStartSample = chirp.length + gapSamples;
  const totalLen = rightStartSample + chirp.length + tailSamples;

  const left = new Float32Array(totalLen);
  const right = new Float32Array(totalLen);

  left.set(chirp, leftStartSample);
  right.set(chirp, rightStartSample);

  return {
    left,
    right,
    referenceChirp: chirp,
    leftStartSample,
    rightStartSample,
    sampleRate,
  };
}

/**
 * Generates a continuous stereo stimulus for Subwoofer delay measurement:
 * 1) Plays a short 1.8 kHz - 9 kHz timing anchor chirp on Front Left (which passes HPF on FL)
 *    so the exact acoustic stream origin can be locked to FL without OS startup latency error;
 * 2) Followed at an exact sample offset by a 50-80 Hz low-frequency chirp burst on L+R for the Subwoofer.
 */
export function generateSubwooferTimingStimulus(
  sampleRate: number,
): SubTimingStimulus {
  const anchorChirp = generateBandChirp(sampleRate, 0.09, 1800, 9200, 0.8);
  const gapSamples = Math.round(sampleRate * 0.35);
  // 280 ms 50 -> 80 Hz burst (~18 cycles, clean Tukey envelope for well-defined low-freq group arrival)
  const subBurst = generateBandChirp(sampleRate, 0.28, 50, 80, 0.88);
  const tailSamples = Math.round(sampleRate * 0.25);

  const anchorStartSample = 0;
  const subStartSample = anchorChirp.length + gapSamples;
  const totalLen = subStartSample + subBurst.length + tailSamples;

  const left = new Float32Array(totalLen);
  const right = new Float32Array(totalLen);

  left.set(anchorChirp, anchorStartSample);
  left.set(subBurst, subStartSample);
  right.set(subBurst, subStartSample);

  return {
    left,
    right,
    anchorChirp,
    subBurst,
    anchorStartSample,
    subStartSample,
    sampleRate,
  };
}

/**
 * Generates a 50-110 Hz crossover-region log-sweep burst played simultaneously through door speakers (HPF)
 * and subwoofer (LPF) to measure real acoustic phase summation at 0° vs 180° subwoofer polarity.
 */
export function generatePolarityCrossoverStimulus(
  sampleRate: number,
  crossoverHz = 80,
): { monoBurst: Float32Array; lowHz: number; highHz: number } {
  const lowHz = Math.max(40, crossoverHz * 0.625); // 50 Hz for 80 Hz XO
  const highHz = Math.min(160, crossoverHz * 1.375); // 110 Hz for 80 Hz XO
  const durationSec = 0.85;
  const n = Math.round(sampleRate * durationSec);
  const monoBurst = new Float32Array(n);

  const R = Math.log(highHz / lowHz);
  const K = (2 * Math.PI * lowHz * durationSec) / R;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const phase = K * (Math.exp((t * R) / durationSec) - 1.0);
    monoBurst[i] = Math.sin(phase) * 0.85;
  }

  const fade = Math.round(n * 0.1);
  applyTukeyFadeInPlace(monoBurst, fade, fade);
  return { monoBurst, lowHz, highHz };
}

/**
 * Generates a Farina (2000) Exponential Sine Sweep (20 Hz -> 20 kHz) and its exact analytical
 * amplitude-compensated inverse filter so deconvolution yields a 0 dB flat transfer function
 * for a unity-gain system while separating harmonic distortion products into negative time.
 */
export function generateExponentialSineSweep(
  sampleRate: number,
  durationSec = 3.0,
  fStartHz = 20,
  fEndHz = 20000,
  amplitude = 0.82,
): SweepStimulus {
  const safeEndHz = Math.min(fEndHz, sampleRate * 0.46);
  const n = Math.max(1024, Math.round(sampleRate * durationSec));
  const sweep = new Float32Array(n);
  const inverseFilter = new Float32Array(n);

  const R = Math.log(safeEndHz / fStartHz);
  const T = n / sampleRate;
  const K = (2 * Math.PI * fStartHz * T) / R;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const phase = K * (Math.exp((t * R) / T) - 1.0);
    sweep[i] = Math.sin(phase) * amplitude;
  }

  // Gentle fade-in (40 ms) and fade-out (25 ms) to eliminate speaker transient clicks
  const fadeIn = Math.round(sampleRate * 0.04);
  const fadeOut = Math.round(sampleRate * 0.025);
  applyTukeyFadeInPlace(sweep, fadeIn, fadeOut);

  // Farina inverse filter: time-reversed sweep modulated by exponential decay exp(-t * R / T) (-6 dB/oct)
  // Scale factor (R / (T * sampleRate)) * (2 / amplitude^2) normalizes linear impulse/transfer-function gain to unity (0 dB)!
  // Let's normalize exact energy analytically using Parseval/stationary-phase integral:
  // At angular frequency w, |X(w)|^2 = (pi * T * amplitude^2) / (2 * w * R), and |X_inv(w)| = |X(w)| * (w / w1_scale)
  // Setting scale so |X(w) * X_inv(w)| = 1.0 across the passband:
  // For x(t) = A sin(...), if x_inv(T-t) = c * x(t) * exp(-t * R / T), Wait:
  // At instant t, instantaneous freq is f(t) = f1 * exp(t * R / T), so x_inv has amplitude c * A * exp(-t * R / T) = c * A * (f1 / f(t)) at frequency f(t)!
  // By stationary phase, |DFT(x)(f)| = A * sqrt(sampleRate * T / (4 * f * R)) * sampleRate? Let's check discrete sum:
  // Discrete DFT X[k] = sum_{n=0}^{N-1} x[n] e^{-j 2pi k n / N}.
  // By stationary phase in discrete samples (rate fs):
  // d^2(phase)/dn^2 = 2 * pi * f / (fs^2 * T / R) = (2 * pi * f * R) / (T * fs^2).
  // Stationary phase magnitude: |X(f)| ≈ (A / 2) * sqrt(2 * pi / |phi''|) = (A / 2) * fs * sqrt(T / (f * R)).
  // Meanwhile, for x_inv with envelope c * (f1 / f(t)):
  // |X_inv(f)| ≈ c * (f1 / f) * (A / 2) * fs * sqrt(T / (f * R)) -> product would have f^-2!
  // WAIT A SECOND! Look closely at that exponent!
  // |X(f)| is proportional to 1 / sqrt(f) (-3 dB/octave)!
  // Therefore, to make |X(f) * X_inv(f)| = 1 (flat 0 dB!), |X_inv(f)| must be proportional to +sqrt(f) (+3 dB/octave),
  // which means the envelope multiplying x(t) BEFORE time-reversal is (f(t) / f1)? NO:
  // Wait: x(t) spends MORE time at low frequencies, so |X(f)| ~ 1/sqrt(f).
  // When x_inv(u) = x(T - u) * env(u), the frequency f(t) occurs at u = T - t, so env at frequency f(t) is env(T - t).
  // We need |X_inv(f)| ~ +sqrt(f)! Since raw time-reversed x(T-u) ALSO has magnitude ~ 1/sqrt(f),
  // multiplying by (f(t) / f1)^1 = exp(+t * R / T) makes |X_inv(f)| ~ (f / f1) * (1 / sqrt(f)) = sqrt(f) / f1!
  // THEN |X(f) * X_inv(f)| ~ (1 / sqrt(f)) * (sqrt(f) / f1) = CONSTANT (100% FLAT 0 dB)!!
  // Let's double check Farina 2000 eq. (11)!
  // In Farina 2000: as u goes from 0 (high frequency f2!) to T (low frequency f1!),
  // Farina writes env(u) = exp(-u * R / T) where u = 0 is HIGH frequency f2 and u = T is LOW frequency f1!
  // Substitute u = T - t: exp(-(T - t) * R / T) = exp(-R) * exp(+t * R / T) = (f1 / f2) * (f(t) / f1) = f(t) / f2!!
  // BINGO!! Catching `u` vs `t` right there saved a 6 dB/octave tilt error!
  // Let's verify the exact discrete constant `scale`:
  // Product |X(f) * X_inv(f)| = [(A / 2) * fs * sqrt(T / (f * R))] * [scale * (f / f2) * (A / 2) * fs * sqrt(T / (f * R))]
  //                           = scale * (A^2 / 4) * fs^2 * (T / (R * f2))!
  // Setting that equal to 1.0 gives:
  //   scale = (4 * R * f2) / (A^2 * fs^2 * T)!
  const scale = (4.0 * R * safeEndHz) / (amplitude * amplitude * sampleRate * sampleRate * T);

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate; // t corresponds to sweep[i], which sits at u = n - 1 - i in inverseFilter
    const env = Math.exp(((t - T) * R) / T); // = f(t) / fEndHz = exp(-u * R / T)!
    inverseFilter[n - 1 - i] = sweep[i] * env * scale;
  }

  return {
    sweep,
    inverseFilter,
    sampleRate,
    fStartHz,
    fEndHz: safeEndHz,
    durationSec: T,
    amplitude,
  };
}
