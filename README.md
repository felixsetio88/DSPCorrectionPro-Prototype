# DSPCorrectionPro

**DSPCorrectionPro** is a cross-platform React Native (iOS & Android) real-time car audio DSP tuning, acoustic measurement, RTA, and SPL application. Every graph, delay, SPL reading, EQ correction, and PDF report is computed end-to-end from real hardware audio capture and signal processing — with zero mock, placeholder, or simulated values.

---

## Key Capabilities

1. **Easy Auto Setup (Guided 5-Step Wizard: Crossover → Time Alignment → Equalizer → Report)**
   - **Step 1 – Pre-Check & Setup**: Confirms head-unit Time Alignment & EQ are flat (`0`), selects subwoofer presence, enumerates internal & external USB/Lightning/wired/Bluetooth microphones, imports `.cal` / `.txt` frequency-response calibration files, selects Target Curve (**Harman**, **Audiofrog**, **B&K House Curve**, **Flat / Studio Reference**, **SQL / Warm Vocal**, **Dynamic / V-Shape**, or **Custom**), and configures Head Unit EQ (**8, 10, 13, 15, 31-band, or Custom** with editable center frequencies in Hz).
   - **Step 2 – Crossover, Mic Placement & Pink-Noise Volume Check**: Computes starting HPF/LPF crossovers (`80 Hz` 24 dB/oct with subwoofer, `50 Hz` 12 dB/oct without), displays driver's-ear microphone placement visual, and runs a live pink-noise level check with a target green zone (`70–86 dB`) and red clipping warning.
   - **Step 3 – Time Alignment**:
     - Measures **Front (`FL`, `FR`)** with fader Front, **Rear (`RL`, `RR`)** with fader Rear, and **Subwoofer (`50–80 Hz`)** with optional **`0° / 180°` acoustic crossover summation polarity check**.
     - Automatically detects active Bluetooth audio routes, warns about Bluetooth codec latency, and offers a **Manual Distance (`cm`)** fallback.
     - Displays head-unit delays (`ms` and `cm`) on a top-down car cabin diagram and confirms fader/balance reset to center.
   - **Step 4 – Multi-Pass Equalizer Correction (Up to 3 Passes)**:
     - Captures cabin response using a **Farina Exponential Sine Sweep (`20 Hz – 20 kHz`)** and analytical inverse filter deconvolution (separating harmonic distortion products from linear impulse response).
     - Flags large subwoofer-to-midrange gain imbalances with a one-line sub gain suggestion.
     - Optimizes RBJ peaking-EQ biquad bands accounting for adjacent filter overlap, showing **Before**, **Projected After**, **Actual After**, and **Target** across up to 3 iterative measurement passes.
   - **Step 5 – Final Report, PDF Export & History**:
     - Generates a vector ISO-32000 PDF 1.4 report (graphs, crossovers, delays in `ms` & `cm`, and full EQ settings) with native Downloads save & OS Share Sheet, and automatically saves to **History**.

2. **Real-Time Analyzer (RTA)**
   - Live `8192`-point Hann-windowed FFT spectrum (`20 Hz – 20 kHz`) from native `Float32` PCM frames.
   - Slide-up settings: Octave resolution (`1/3`, `1/6`, `1/12`, `1/24`, `Raw`), IEC 61672 Weighting (`Z`, `A`, `C`), Averaging (`Fast`, `Slow`, `Exponential`, `Infinite`), Peak Hold (`Off`, `Timed Decay`, `Infinite`, `Clear`), Target Curve overlay, Display style (`Bars`, `Line`, `Filled Area`), **Freeze / Snapshot**, and built-in low-latency **Test Signal Generator** (`Pink Noise`, `White Noise`, `Sine` + volume).

3. **SPL Meter**
   - Live IEC 61672 digital IIR biquad time-domain weighting (`dBA`, `dBC`, `dBZ`) and exponential RMS detector (`Fast` 125 ms, `Slow` 1000 ms, asymmetric `Impulse` 35 ms / 1500 ms).
   - Per-microphone manual calibration offset (`dB`) + live external reference calibrator matching, `Min` / `Max` / `Average (Leq)` / `Peak Hold` with Reset, color-coded loud-level warnings, and one-tap save to **History**.

4. **History**
   - Persistent local storage of completed Auto-Setup Tuning Reports and saved SPL logs with **View**, **Rename**, **Delete**, and **Re-download / Share PDF**.

---

## Project Architecture

```text
DSPCorrectionPro/
├── android/app/src/main/java/com/dspcorrectionpro/audio/
│   ├── DSPAudioEngineModule.kt   # Android AudioRecord (UNPROCESSED) + AudioTrack full-duplex Float32 engine
│   └── DSPAudioPackage.kt
├── ios/DSPCorrectionPro/
│   ├── DSPAudioEngine.h
│   └── DSPAudioEngine.mm         # iOS AVAudioSessionModeMeasurement + AVAudioEngine + C++ AVAudioSourceNode
├── assets/fonts/                 # Bundled Poppins Regular, Medium, SemiBold, Bold TTF fonts
├── src/
│   ├── dsp/                      # Pure TypeScript DSP: FFT, IEC 61672 weighting, fractional-octave smoothing,
│   │                             # .cal parser, Farina sweep deconvolution, GCC-PHAT delay, RBJ EQ optimizer
│   ├── native/DSPAudioEngine.ts  # Strongly-typed NativeModules & NativeEventEmitter bridge
│   ├── services/                 # Vector PDF 1.4 generator & AsyncStorage persistence
│   ├── components/               # SVG charts, CarCabinDiagram, FaderGraphic, CrossoverDiagram, LevelMeter
│   └── screens/                  # SetupScreen, RtaScreen, SplScreen, HistoryScreen
└── __tests__/dspPipeline.test.ts # Mathematical & end-to-end DSP verification suite
```

---

## Setup & Build Instructions

### Prerequisites
- **Node.js** `>= 18` and `npm`
- **Android**: JDK 17 or 21, Android SDK Platform 34/35, Android Build-Tools 35.0.0 (`ANDROID_HOME` configured)
- **iOS** (macOS host): Xcode `>= 15`, CocoaPods (`gem install cocoapods`)

### 1. Install JavaScript Dependencies
```bash
cd DSPCorrectionPro
npm install
```

### 2. Run DSP Verification Tests & Typecheck
```bash
npx tsc --noEmit
npm test
```

### 3. Run on Android (Physical Device Recommended for Acoustic Capture)
Connect an Android device via USB (with USB Debugging enabled):
```bash
npx react-native run-android
```
Or assemble a standalone debug APK:
```bash
cd android && ./gradlew assembleDebug
# Output APK: android/app/build/outputs/apk/debug/app-debug.apk
```

### 4. Run on iOS (Physical iPhone/iPad Recommended for Acoustic Capture)
On macOS:
```bash
cd ios
pod install
cd ..
npx react-native run-ios --device
```
*(In Xcode, select your Apple Developer Team under `Signing & Capabilities` when deploying to a physical iPhone or iPad.)*

---

## Platform-Level Audio & Measurement Limitations

To ensure measurement integrity without fabricated numbers, **DSPCorrectionPro** explicitly accounts for and surfaces the following mobile OS hardware constraints:

1. **iOS `AVAudioSessionModeMeasurement` vs Internal Mic Roll-Off**:
   - On iOS, `DSPAudioEngine.mm` activates `AVAudioSessionCategoryPlayAndRecord` with `AVAudioSessionModeMeasurement`, which disables Apple's automatic gain control (AGC), voice processing, and steep voice high-pass filter.
   - Built-in iPhone MEMS microphones still exhibit physical acoustic roll-off below ~35–40 Hz; for competition-grade sub-30 Hz tuning, connect a calibrated external USB/Lightning measurement microphone (e.g., miniDSP UMIK-1 or Dayton iMM-6C) and load its `.cal` file in Step 1.

2. **Android `UNPROCESSED` Audio Source Support**:
   - `DSPAudioEngineModule.kt` queries `AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED` and opens `MediaRecorder.AudioSource.UNPROCESSED` whenever supported by the device HAL.
   - On budget/older Android devices whose HAL does not advertise `UNPROCESSED`, the engine falls back to `AudioSource.VOICE_RECOGNITION` (which Android CDD mandates must disable AGC and noise suppression) and displays an honest notice banner in the UI.

3. **OS Round-Trip Buffer Latency & Inter-Speaker Timing Accuracy**:
   - Both iOS and Android audio stacks introduce non-zero output/input buffer latency (`5–35 ms` depending on device HAL), and separate playback invocations can suffer startup jitter.
   - **How DSPCorrectionPro solves this**:
     - Left/Right pairs (`FL`+`FR` and `RL`+`RR`) are played within a **single continuous uninterrupted stereo PCM stream** at a known exact sample offset, canceling OS output/input buffer startup jitter to single-sample accuracy (`±0.02 ms` at `48 kHz`).
     - During Subwoofer timing (`50–80 Hz`), a short high-frequency timing anchor chirp (`1.8–9.2 kHz`) is emitted first on Front Left (`FL`) within the same continuous buffer so the subwoofer arrival is referenced acoustically to `FL` with zero inter-pass clock drift.
   - **Bluetooth Latency**: Bluetooth A2DP codecs add `100–300 ms` of variable packet buffering and jitter. When Bluetooth output is detected, the app displays a warning recommending a **wired AUX / USB DAC** connection and offers a **Manual Distance (`cm`)** fallback.

4. **Absolute SPL Reference Calibration**:
   - Mobile OS APIs deliver normalized digital `dBFS` (`[-1.0, +1.0]`) without standardized factory acoustic sensitivity metadata across phone models.
   - **DSPCorrectionPro** maps `-26 dBFS RMS = 94.0 dB SPL` (`0 dBFS RMS = 120.0 dB SPL`) as baseline, parses `"Sens Factor = ... dB"` headers from `.cal` files automatically, lets users save a per-microphone dB offset (or match an external reference meter live), and clearly labels readings as **Uncalibrated** until a calibration profile is set for the active microphone.
