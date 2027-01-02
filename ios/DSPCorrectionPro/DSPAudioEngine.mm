#import "DSPAudioEngine.h"
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <React/RCTUtils.h>
#include <atomic>
#include <cmath>
#include <memory>
#include <mutex>
#include <vector>
#include <algorithm>

namespace {

/**
 * 4-point Catmull-Rom cubic resampler so stimuli synthesized at requestedRate
 * play at exact pitch and duration if hardware locks to a different sample rate (e.g. 44.1 kHz vs 48 kHz).
 */
std::vector<float> resampleFloatBuffer(const float *src, int srcLen, int srcRate, int dstRate) {
  if (srcLen <= 0 || !src) return {};
  if (srcRate <= 0 || dstRate <= 0 || srcRate == dstRate) {
    return std::vector<float>(src, src + srcLen);
  }
  double ratio = (double)srcRate / (double)dstRate;
  int dstLen = std::max(1, (int)std::llround((double)srcLen / ratio));
  std::vector<float> out(dstLen);

  auto sampleAt = [&](int idx) -> float {
    int clamped = std::max(0, std::min(srcLen - 1, idx));
    return src[clamped];
  };

  for (int i = 0; i < dstLen; i++) {
    double pos = i * ratio;
    int i1 = (int)std::floor(pos);
    double t = pos - i1;

    float y0 = sampleAt(i1 - 1);
    float y1 = sampleAt(i1);
    float y2 = sampleAt(i1 + 1);
    float y3 = sampleAt(i1 + 2);

    double a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    double a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    double a2 = -0.5 * y0 + 0.5 * y2;
    double a3 = y1;

    double val = ((a0 * t + a1) * t + a2) * t + a3;
    out[i] = (float)std::max(-1.0, std::min(1.0, val));
  }
  return out;
}

/**
 * Extracts channel 0 mono samples from any AVAudioPCMBuffer (handles 1-ch, 2-ch stereo USB interfaces,
 * multi-channel interfaces, non-interleaved float32, interleaved float32, and int16 fallback).
 */
bool extractChannelZeroFloat(AVAudioPCMBuffer *buffer, std::vector<float> &tempOut) {
  if (!buffer || buffer.frameLength == 0) return false;
  AVAudioFrameCount frames = buffer.frameLength;
  AVAudioChannelCount chCount = buffer.format.channelCount;
  if (chCount == 0) return false;

  tempOut.resize(frames);

  if (buffer.floatChannelData != nullptr && !buffer.format.isInterleaved) {
    const float *ch0 = buffer.floatChannelData[0];
    if (!ch0) return false;
    std::copy(ch0, ch0 + frames, tempOut.begin());
    return true;
  }

  const AudioBufferList *abl = buffer.audioBufferList;
  if (!abl || abl->mNumberBuffers == 0 || !abl->mBuffers[0].mData) {
    return false;
  }

  AVAudioCommonFormat commonFmt = buffer.format.commonFormat;
  if (commonFmt == AVAudioPCMFormatFloat32) {
    const float *raw = (const float *)abl->mBuffers[0].mData;
    int stride = buffer.format.isInterleaved ? (int)chCount : 1;
    for (AVAudioFrameCount i = 0; i < frames; i++) {
      tempOut[i] = raw[i * stride];
    }
    return true;
  } else if (commonFmt == AVAudioPCMFormatInt16) {
    const int16_t *raw = (const int16_t *)abl->mBuffers[0].mData;
    int stride = buffer.format.isInterleaved ? (int)chCount : 1;
    const float scale = 1.0f / 32768.0f;
    for (AVAudioFrameCount i = 0; i < frames; i++) {
      tempOut[i] = (float)raw[i * stride] * scale;
    }
    return true;
  }

  return false;
}

/**
 * Lock-free-progress capture slot attached to the persistent full-duplex Timing Session input tap.
 */
struct TimingCaptureSlot {
  std::vector<float> recorded;
  std::atomic<int> writePos{0};
  std::atomic<int> preRollFrames{0};
  std::atomic<int> targetTotalFrames{0};
  std::atomic<int> clippedCount{0};
  std::atomic<bool> preRollSignaled{false};
  std::atomic<bool> doneSignaled{false};
  std::atomic<bool> aborted{false};
  dispatch_semaphore_t preRollSem;
  dispatch_semaphore_t doneSem;

  explicit TimingCaptureSlot(int capacity, int preRoll, int initialTarget)
      : recorded(capacity, 0.0f),
        writePos(0),
        preRollFrames(preRoll),
        targetTotalFrames(initialTarget),
        clippedCount(0),
        preRollSignaled(false),
        doneSignaled(false),
        aborted(false),
        preRollSem(dispatch_semaphore_create(0)),
        doneSem(dispatch_semaphore_create(0)) {}
};

} // namespace

@interface DSPAudioEngine () <UIDocumentPickerDelegate>
@end

@implementation DSPAudioEngine {
  std::atomic<bool> _hasListeners;
  NSString *_preferredInputUid;
  std::mutex _engineMutex;
  std::mutex _captureAccumMutex;

  // Tracks active AVAudioSession configuration to avoid redundant setCategory/setActive collisions
  // when starting generator alongside live capture.
  BOOL _sessionConfigured;
  BOOL _configuredAllowHfp;
  NSString *_configuredInputUid;

  // Live capture engine
  AVAudioEngine *_captureEngine;
  std::atomic<bool> _isCapturing;
  std::vector<float> _captureAccum;
  int _targetHopSize;

  // Real-time continuous signal generator engine
  AVAudioEngine *_generatorEngine;
  AVAudioSourceNode *_sourceNode;
  std::atomic<bool> _isGenerating;
  std::atomic<int> _genType; // 0 = pink, 1 = white, 2 = sine
  std::atomic<double> _genFreqHz;
  std::atomic<double> _genVolume;
  std::atomic<int> _genChannel; // 0 = stereo, 1 = left, 2 = right

  // Persistent continuous full-duplex Timing Session (Steps 3, 4, 5: Front, Rear, Sub)
  AVAudioEngine *_timingEngine;
  AVAudioPlayerNode *_timingPlayer;
  AVAudioFormat *_timingStereoFormat;
  std::atomic<bool> _timingSessionActive;
  int _timingSampleRate;
  double _timingHardwareLatencyMs;
  std::mutex _timingSlotMutex;
  std::shared_ptr<TimingCaptureSlot> _activeTimingSlot;

  // Measurement lock
  std::atomic<bool> _isMeasuring;

  // Document picker callbacks
  RCTPromiseResolveBlock _pickerResolve;
  RCTPromiseRejectBlock _pickerReject;
}

RCT_EXPORT_MODULE(DSPAudioEngine);

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (instancetype)init {
  if (self = [super init]) {
    _hasListeners.store(false);
    _isCapturing.store(false);
    _isGenerating.store(false);
    _timingSessionActive.store(false);
    _isMeasuring.store(false);
    _sessionConfigured = NO;
    _configuredAllowHfp = NO;
    _configuredInputUid = nil;
    _timingSampleRate = 48000;
    _timingHardwareLatencyMs = 0.0;
    _targetHopSize = 2048;
    _genType.store(0);
    _genFreqHz.store(1000.0);
    _genVolume.store(0.5);
    _genChannel.store(0);

    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self
           selector:@selector(handleRouteChange:)
               name:AVAudioSessionRouteChangeNotification
             object:nil];
    [nc addObserver:self
           selector:@selector(handleAudioInterruption:)
               name:AVAudioSessionInterruptionNotification
             object:nil];
    [nc addObserver:self
           selector:@selector(handleMediaServicesReset:)
               name:AVAudioSessionMediaServicesWereResetNotification
             object:nil];
    [nc addObserver:self
           selector:@selector(handleAppDidEnterBackground:)
               name:UIApplicationDidEnterBackgroundNotification
             object:nil];
  }
  return self;
}

- (void)dealloc {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self stopTimingSessionInternal];
  [self stopLiveCaptureInternal];
  [self stopGeneratorInternal];
}

- (NSArray<NSString *> *)supportedEvents {
  return @[ @"onAudioFrame", @"onAudioRouteChanged", @"onAudioError" ];
}

- (void)startObserving {
  _hasListeners.store(true);
}

- (void)stopObserving {
  _hasListeners.store(false);
}

- (void)handleRouteChange:(NSNotification *)notification {
  if (_hasListeners.load()) {
    [self sendEventWithName:@"onAudioRouteChanged" body:[self buildRouteInfoDict]];
  }
}

- (void)handleAudioInterruption:(NSNotification *)notification {
  NSNumber *typeNum = notification.userInfo[AVAudioSessionInterruptionTypeKey];
  if (!typeNum) return;
  AVAudioSessionInterruptionType type = (AVAudioSessionInterruptionType)[typeNum unsignedIntegerValue];

  if (type == AVAudioSessionInterruptionTypeBegan) {
    BOOL wasActive = _isCapturing.load() || _isGenerating.load() || _timingSessionActive.load();
    [self stopTimingSessionInternal];
    [self stopLiveCaptureInternal];
    [self stopGeneratorInternal];
    {
      std::lock_guard<std::mutex> lock(_engineMutex);
      _sessionConfigured = NO;
    }
    if (wasActive && _hasListeners.load()) {
      [self sendEventWithName:@"onAudioError"
                         body:@{ @"message": @"Audio interrupted by iOS system or call. Tap or re-focus to resume." }];
    }
  } else if (type == AVAudioSessionInterruptionTypeEnded) {
    if (_hasListeners.load()) {
      [self sendEventWithName:@"onAudioRouteChanged" body:[self buildRouteInfoDict]];
    }
  }
}

- (void)handleMediaServicesReset:(NSNotification *)notification {
  [self stopTimingSessionInternal];
  [self stopLiveCaptureInternal];
  [self stopGeneratorInternal];
  {
    std::lock_guard<std::mutex> lock(_engineMutex);
    _sessionConfigured = NO;
  }
  if (_hasListeners.load()) {
    [self sendEventWithName:@"onAudioError"
                       body:@{ @"message": @"iOS audio media services were reset. Stream paused." }];
    [self sendEventWithName:@"onAudioRouteChanged" body:[self buildRouteInfoDict]];
  }
}

- (void)handleAppDidEnterBackground:(NSNotification *)notification {
  BOOL wasActive = _isCapturing.load() || _isGenerating.load() || _timingSessionActive.load();
  if (wasActive) {
    [self stopTimingSessionInternal];
    [self stopLiveCaptureInternal];
    [self stopGeneratorInternal];
    {
      std::lock_guard<std::mutex> lock(_engineMutex);
      _sessionConfigured = NO;
    }
    if (_hasListeners.load()) {
      [self sendEventWithName:@"onAudioError"
                         body:@{ @"message": @"Audio capture paused while app was in background." }];
    }
  }
}

#pragma mark - Audio Session Setup (Measurement Mode)

- (BOOL)isAnyAudioStreamActive {
  return _isCapturing.load() || _isGenerating.load() || _timingSessionActive.load() || _isMeasuring.load();
}

/**
 * Only enable AVAudioSessionCategoryOptionAllowBluetooth (Hands-Free Profile / narrowband SCO)
 * when the user has explicitly selected a Bluetooth HFP/LE microphone. Otherwise keep car head units
 * on full-bandwidth stereo A2DP / wired / USB!
 */
- (BOOL)shouldEnableBluetoothHfpInput {
  if (_preferredInputUid == nil || _preferredInputUid.length == 0) {
    return NO;
  }
  AVAudioSession *session = [AVAudioSession sharedInstance];
  for (AVAudioSessionPortDescription *port in session.availableInputs) {
    if ([port.UID isEqualToString:_preferredInputUid]) {
      return [port.portType isEqualToString:AVAudioSessionPortBluetoothHFP] ||
             [port.portType isEqualToString:AVAudioSessionPortBluetoothLE];
    }
  }
  return NO;
}

- (void)applyPreferredInputOnSession:(AVAudioSession *)session {
  if (_preferredInputUid != nil) {
    for (AVAudioSessionPortDescription *port in session.availableInputs) {
      if ([port.UID isEqualToString:_preferredInputUid]) {
        [session setPreferredInput:port error:nil];
        break;
      }
    }
  } else {
    [session setPreferredInput:nil error:nil];
  }
}

/**
 * Must be called while holding _engineMutex (or on exclusive measurement startup).
 * Skips redundant setCategory:/setActive: calls if an audio engine stream is already active
 * with compatible category options, preventing dual-AVAudioEngine tap stalls on iOS/USB audio.
 */
- (BOOL)ensureMeasurementAudioSessionLocked:(NSError **)outError {
  AVAudioSession *session = [AVAudioSession sharedInstance];
  BOOL wantHfp = [self shouldEnableBluetoothHfpInput];
  BOOL otherStreamRunning =
      (_isCapturing.load() && _captureEngine != nil && _captureEngine.isRunning) ||
      (_isGenerating.load() && _generatorEngine != nil && _generatorEngine.isRunning) ||
      (_timingSessionActive.load() && _timingEngine != nil && _timingEngine.isRunning);

  BOOL sameInputUid =
      (_preferredInputUid == nil && _configuredInputUid == nil) ||
      (_preferredInputUid != nil && _configuredInputUid != nil &&
       [_preferredInputUid isEqualToString:_configuredInputUid]);

  if (_sessionConfigured && otherStreamRunning && (_configuredAllowHfp == wantHfp)) {
    if (!sameInputUid) {
      [self applyPreferredInputOnSession:session];
      _configuredInputUid = [_preferredInputUid copy];
    }
    return YES;
  }

  AVAudioSessionCategoryOptions options =
      AVAudioSessionCategoryOptionDefaultToSpeaker |
      AVAudioSessionCategoryOptionAllowBluetoothA2DP;
  if (wantHfp) {
    options |= AVAudioSessionCategoryOptionAllowBluetooth;
  }

  // AVAudioSessionModeMeasurement disables iOS AGC, voice EQ, and low-frequency HPF
  if (![session setCategory:AVAudioSessionCategoryPlayAndRecord
                       mode:AVAudioSessionModeMeasurement
                    options:options
                      error:outError]) {
    _sessionConfigured = NO;
    return NO;
  }

  [session setPreferredSampleRate:48000.0 error:nil];
  [session setPreferredIOBufferDuration:0.0053 error:nil]; // ~256 frames @ 48 kHz
  [self applyPreferredInputOnSession:session];

  if (![session setActive:YES error:outError]) {
    _sessionConfigured = NO;
    return NO;
  }

  _sessionConfigured = YES;
  _configuredAllowHfp = wantHfp;
  _configuredInputUid = [_preferredInputUid copy];
  return YES;
}

#pragma mark - Permissions & Routing

RCT_EXPORT_METHOD(requestMicrophonePermission:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [[AVAudioSession sharedInstance] requestRecordPermission:^(BOOL granted) {
    resolve(@(granted));
  }];
}

RCT_EXPORT_METHOD(getAudioRouteInfo:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  // Query passively without activating PlayAndRecord so app launch never ducks background music or CarPlay
  resolve([self buildRouteInfoDict]);
}

RCT_EXPORT_METHOD(selectInputDevice:(NSString *)deviceId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  AVAudioSession *session = [AVAudioSession sharedInstance];

  {
    std::lock_guard<std::mutex> lock(_engineMutex);
    if (deviceId == nil || deviceId.length == 0 || [deviceId isEqualToString:@"default"]) {
      _preferredInputUid = nil;
    } else {
      _preferredInputUid = [deviceId copy];
    }

    BOOL wantHfp = [self shouldEnableBluetoothHfpInput];
    if (wantHfp != _configuredAllowHfp) {
      _sessionConfigured = NO;
    }

    if ([self isAnyAudioStreamActive]) {
      if (!_sessionConfigured) {
        [self ensureMeasurementAudioSessionLocked:nil];
      } else {
        [self applyPreferredInputOnSession:session];
        _configuredInputUid = [_preferredInputUid copy];
      }
    }
  }

  NSDictionary *info = [self buildRouteInfoDict];
  if (_hasListeners.load()) {
    [self sendEventWithName:@"onAudioRouteChanged" body:info];
  }
  resolve(info);
}

- (NSString *)classifyInputPort:(AVAudioSessionPort)portType {
  if ([portType isEqualToString:AVAudioSessionPortBuiltInMic]) return @"internal";
  if ([portType isEqualToString:AVAudioSessionPortUSBAudio]) return @"usb";
  if ([portType isEqualToString:AVAudioSessionPortHeadsetMic] ||
      [portType isEqualToString:AVAudioSessionPortLineIn]) return @"wired";
  if ([portType isEqualToString:AVAudioSessionPortBluetoothHFP] ||
      [portType isEqualToString:AVAudioSessionPortBluetoothLE]) return @"bluetooth";
  return @"external";
}

- (NSString *)classifyOutputPort:(AVAudioSessionPort)portType {
  if ([portType isEqualToString:AVAudioSessionPortBluetoothA2DP] ||
      [portType isEqualToString:AVAudioSessionPortBluetoothHFP] ||
      [portType isEqualToString:AVAudioSessionPortBluetoothLE]) return @"bluetooth";
  if ([portType isEqualToString:AVAudioSessionPortUSBAudio]) return @"usb";
  if ([portType isEqualToString:AVAudioSessionPortHeadphones] ||
      [portType isEqualToString:AVAudioSessionPortLineOut]) return @"wired";
  if ([portType isEqualToString:AVAudioSessionPortBuiltInSpeaker] ||
      [portType isEqualToString:AVAudioSessionPortBuiltInReceiver]) return @"speaker";
  return @"other";
}

- (NSDictionary *)buildRouteInfoDict {
  AVAudioSession *session = [AVAudioSession sharedInstance];
  NSArray<AVAudioSessionPortDescription *> *available = session.availableInputs ?: @[];
  NSMutableArray *inputsArr = [NSMutableArray array];
  AVAudioSessionPortDescription *matchedPref = nil;

  for (NSUInteger i = 0; i < available.count; i++) {
    AVAudioSessionPortDescription *p = available[i];
    if (_preferredInputUid != nil && [p.UID isEqualToString:_preferredInputUid]) {
      matchedPref = p;
    }
    [inputsArr addObject:@{
      @"id": p.UID ?: @"default",
      @"name": p.portName ?: @"Microphone",
      @"category": [self classifyInputPort:p.portType],
      @"isDefault": @(i == 0)
    }];
  }

  if (inputsArr.count == 0) {
    [inputsArr addObject:@{
      @"id": @"default",
      @"name": @"Internal Microphone",
      @"category": @"internal",
      @"isDefault": @YES
    }];
  }

  AVAudioSessionPortDescription *activeIn =
      matchedPref ?: session.currentRoute.inputs.firstObject ?: available.firstObject;
  NSString *selId = activeIn.UID ?: (_preferredInputUid ?: @"default");
  NSString *selName = activeIn.portName ?: @"Internal Microphone";
  NSString *selCat = activeIn ? [self classifyInputPort:activeIn.portType] : @"internal";

  AVAudioSessionPortDescription *activeOut = session.currentRoute.outputs.firstObject;
  NSString *outName = activeOut.portName ?: @"Device Speaker";
  NSString *outCat = activeOut ? [self classifyOutputPort:activeOut.portType] : @"speaker";

  double sr = session.sampleRate > 0 ? session.sampleRate : 48000.0;
  double inLatMs = (session.inputLatency + session.IOBufferDuration) * 1000.0;
  double outLatMs = (session.outputLatency + session.IOBufferDuration) * 1000.0;

  return @{
    @"inputs": inputsArr,
    @"selectedInputId": selId,
    @"selectedInputName": selName,
    @"outputName": outName,
    @"outputCategory": outCat,
    @"isBluetoothOutput": @([outCat isEqualToString:@"bluetooth"]),
    @"isBluetoothInput": @([selCat isEqualToString:@"bluetooth"]),
    @"sampleRate": @((int)std::round(sr)),
    @"isUnprocessedSupported": @YES,
    @"hardwareInputLatencyMs": @(inLatMs),
    @"hardwareOutputLatencyMs": @(outLatMs)
  };
}

#pragma mark - Live Microphone Capture

RCT_EXPORT_METHOD(startLiveCapture:(int)hopSize
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if ([AVAudioSession sharedInstance].recordPermission != AVAudioSessionRecordPermissionGranted) {
    reject(@"PERMISSION_DENIED", @"Microphone permission is required before starting audio capture.", nil);
    return;
  }
  if (_isMeasuring.load()) {
    reject(@"ENGINE_BUSY", @"Synchronized acoustic measurement is running.", nil);
    return;
  }

  [self stopTimingSessionInternal];
  [self stopLiveCaptureInternal];

  @try {
    std::lock_guard<std::mutex> lock(_engineMutex);

    NSError *err = nil;
    if (![self ensureMeasurementAudioSessionLocked:&err]) {
      reject(@"AUDIO_SESSION_ERROR", err.localizedDescription ?: @"Failed to configure AVAudioSession", err);
      return;
    }

    int safeHop = std::max(512, std::min(8192, hopSize));
    {
      std::lock_guard<std::mutex> accumLock(_captureAccumMutex);
      _targetHopSize = safeHop;
      _captureAccum.clear();
      _captureAccum.reserve(safeHop * 2);
    }

    _captureEngine = [[AVAudioEngine alloc] init];
    AVAudioInputNode *inputNode = _captureEngine.inputNode;
    AVAudioFormat *hwFormat = [inputNode inputFormatForBus:0];
    AVAudioFormat *tapFormat = [inputNode outputFormatForBus:0];

    if (!hwFormat || hwFormat.sampleRate <= 0 || hwFormat.channelCount == 0 ||
        !tapFormat || tapFormat.sampleRate <= 0 || tapFormat.channelCount == 0) {
      _captureEngine = nil;
      reject(@"INPUT_UNAVAILABLE", @"Hardware audio input is unavailable or has 0 channels.", nil);
      return;
    }

    double sampleRate = tapFormat.sampleRate;
    _isCapturing.store(true);

    __weak DSPAudioEngine *weakSelf = self;
    // Tap using native hardware/output bus format (nil) so 2-channel/multi-channel USB interfaces never throw NSException
    [inputNode installTapOnBus:0
                    bufferSize:1024
                        format:nil
                         block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
      DSPAudioEngine *strongSelf = weakSelf;
      if (!strongSelf || !strongSelf->_isCapturing.load()) return;

      std::vector<float> monoTemp;
      if (!extractChannelZeroFloat(buffer, monoTemp) || monoTemp.empty()) {
        return;
      }

      double tapRate = buffer.format.sampleRate > 0 ? buffer.format.sampleRate : sampleRate;
      std::vector<std::pair<NSString *, int>> readyFrames;

      {
        std::lock_guard<std::mutex> accumLock(strongSelf->_captureAccumMutex);
        if (!strongSelf->_isCapturing.load()) return;

        strongSelf->_captureAccum.insert(
            strongSelf->_captureAccum.end(),
            monoTemp.begin(),
            monoTemp.end());

        int hop = strongSelf->_targetHopSize;
        while ((int)strongSelf->_captureAccum.size() >= hop) {
          int clipped = 0;
          for (int i = 0; i < hop; i++) {
            if (std::fabs(strongSelf->_captureAccum[i]) >= 0.999f) clipped++;
          }
          NSData *pcmData = [NSData dataWithBytes:strongSelf->_captureAccum.data()
                                           length:hop * sizeof(float)];
          NSString *b64 = [pcmData base64EncodedStringWithOptions:0];
          strongSelf->_captureAccum.erase(
              strongSelf->_captureAccum.begin(),
              strongSelf->_captureAccum.begin() + hop);
          readyFrames.emplace_back(b64, clipped);
        }
      }

      if (strongSelf->_hasListeners.load() && strongSelf->_isCapturing.load()) {
        double tsMs = [[NSProcessInfo processInfo] systemUptime] * 1000.0;
        for (const auto &item : readyFrames) {
          [strongSelf sendEventWithName:@"onAudioFrame"
                                   body:@{
                                     @"pcmBase64": item.first,
                                     @"sampleRate": @((int)std::round(tapRate)),
                                     @"clippedSamples": @(item.second),
                                     @"timestampMs": @(tsMs)
                                   }];
        }
      }
    }];

    [_captureEngine prepare];
    if (![_captureEngine startAndReturnError:&err]) {
      _isCapturing.store(false);
      [inputNode removeTapOnBus:0];
      _captureEngine = nil;
      reject(@"CAPTURE_START_ERROR", err.localizedDescription ?: @"Unable to start AVAudioEngine", err);
      return;
    }

    if (_hasListeners.load()) {
      [self sendEventWithName:@"onAudioRouteChanged" body:[self buildRouteInfoDict]];
    }

    resolve(@{
      @"sampleRate": @((int)std::round(sampleRate)),
      @"isUnprocessed": @YES
    });
  } @catch (NSException *ex) {
    _isCapturing.store(false);
    if (_captureEngine != nil) {
      @try {
        [_captureEngine.inputNode removeTapOnBus:0];
        [_captureEngine stop];
      } @catch (NSException *_) {}
      _captureEngine = nil;
    }
    reject(@"CAPTURE_EXCEPTION", ex.reason ?: @"Native AVAudioEngine exception during capture startup", nil);
  }
}

RCT_EXPORT_METHOD(stopLiveCapture:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopLiveCaptureInternal];
  resolve(@YES);
}

- (void)stopLiveCaptureInternal {
  std::lock_guard<std::mutex> lock(_engineMutex);
  _isCapturing.store(false);
  if (_captureEngine != nil) {
    @try {
      [_captureEngine.inputNode removeTapOnBus:0];
      [_captureEngine stop];
    } @catch (NSException *_) {}
    _captureEngine = nil;
  }
  {
    std::lock_guard<std::mutex> accumLock(_captureAccumMutex);
    _captureAccum.clear();
  }
}

#pragma mark - Continuous Test Signal Generator

- (void)applyGeneratorConfig:(NSDictionary *)config {
  NSString *type = config[@"type"];
  if ([type isEqualToString:@"white"]) _genType.store(1);
  else if ([type isEqualToString:@"sine"]) _genType.store(2);
  else _genType.store(0);

  if (config[@"frequencyHz"]) {
    double f = [config[@"frequencyHz"] doubleValue];
    _genFreqHz.store(std::max(20.0, std::min(20000.0, f)));
  }
  if (config[@"volume"]) {
    double v = [config[@"volume"] doubleValue];
    _genVolume.store(std::max(0.0, std::min(1.0, v)));
  }
  NSString *ch = config[@"channel"];
  if ([ch isEqualToString:@"left"]) _genChannel.store(1);
  else if ([ch isEqualToString:@"right"]) _genChannel.store(2);
  else _genChannel.store(0);
}

RCT_EXPORT_METHOD(startSignalGenerator:(NSDictionary *)config
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self applyGeneratorConfig:config];
  [self stopTimingSessionInternal];
  std::lock_guard<std::mutex> lock(_engineMutex);

  if (_isGenerating.load() && _generatorEngine != nil && _generatorEngine.isRunning) {
    resolve(@YES);
    return;
  }

  @try {
    NSError *err = nil;
    if (![self ensureMeasurementAudioSessionLocked:&err]) {
      reject(@"AUDIO_SESSION_ERROR", err.localizedDescription ?: @"Audio session failed", err);
      return;
    }

    double sr = [AVAudioSession sharedInstance].sampleRate;
    if (sr <= 0) sr = 48000.0;

    _generatorEngine = [[AVAudioEngine alloc] init];
    AVAudioFormat *stereoFormat = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:sr channels:2];

    __block double b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    __block uint64_t rng = 88172645463325252ULL;
    __block double phase = 0.0;
    __block double smoothGain = 0.0;

    std::atomic<int> *pType = &_genType;
    std::atomic<double> *pFreq = &_genFreqHz;
    std::atomic<double> *pVol = &_genVolume;
    std::atomic<int> *pChan = &_genChannel;

    _sourceNode = [[AVAudioSourceNode alloc]
        initWithFormat:stereoFormat
           renderBlock:^OSStatus(BOOL *isSilence,
                                 const AudioTimeStamp *timestamp,
                                 AVAudioFrameCount frameCount,
                                 AudioBufferList *outputData) {
      int type = pType->load(std::memory_order_relaxed);
      double freq = pFreq->load(std::memory_order_relaxed);
      double targetVol = pVol->load(std::memory_order_relaxed);
      int chan = pChan->load(std::memory_order_relaxed);

      float *leftOut = (float *)outputData->mBuffers[0].mData;
      float *rightOut = outputData->mNumberBuffers > 1 ? (float *)outputData->mBuffers[1].mData : leftOut;
      double phaseInc = 2.0 * M_PI * freq / sr;

      for (AVAudioFrameCount i = 0; i < frameCount; i++) {
        smoothGain += 0.005 * (targetVol - smoothGain);

        rng ^= rng >> 12;
        rng ^= rng << 25;
        rng ^= rng >> 27;
        double white = ((double)((rng * 2685821657736338717ULL) >> 11) * (1.0 / 9007199254740992.0)) * 2.0 - 1.0;

        double raw = 0.0;
        if (type == 1) {
          raw = white * 0.55;
        } else if (type == 2) {
          raw = std::sin(phase) * 0.75;
          phase += phaseInc;
          if (phase >= 2.0 * M_PI) phase -= 2.0 * M_PI;
        } else {
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.76160 * b5 - white * 0.0168980;
          raw = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
          b6 = white * 0.115926;
        }

        float s = (float)std::max(-0.98, std::min(0.98, raw * smoothGain));
        leftOut[i] = (chan == 0 || chan == 1) ? s : 0.0f;
        if (rightOut != leftOut) {
          rightOut[i] = (chan == 0 || chan == 2) ? s : 0.0f;
        }
      }
      return noErr;
    }];

    [_generatorEngine attachNode:_sourceNode];
    [_generatorEngine connect:_sourceNode to:_generatorEngine.mainMixerNode format:stereoFormat];
    [_generatorEngine prepare];

    if (![_generatorEngine startAndReturnError:&err]) {
      _sourceNode = nil;
      _generatorEngine = nil;
      _isGenerating.store(false);
      reject(@"GEN_START_ERROR", err.localizedDescription ?: @"Failed to start generator", err);
      return;
    }

    _isGenerating.store(true);
    resolve(@YES);
  } @catch (NSException *ex) {
    _sourceNode = nil;
    _generatorEngine = nil;
    _isGenerating.store(false);
    reject(@"GEN_EXCEPTION", ex.reason ?: @"Exception starting signal generator", nil);
  }
}

RCT_EXPORT_METHOD(updateSignalGenerator:(NSDictionary *)config
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if (!_isGenerating.load() || _generatorEngine == nil || !_generatorEngine.isRunning) {
    reject(@"GEN_NOT_RUNNING", @"Signal generator is not currently running.", nil);
    return;
  }
  [self applyGeneratorConfig:config];
  resolve(@YES);
}

RCT_EXPORT_METHOD(stopSignalGenerator:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopGeneratorInternal];
  resolve(@YES);
}

- (void)stopGeneratorInternal {
  std::lock_guard<std::mutex> lock(_engineMutex);
  _isGenerating.store(false);
  if (_generatorEngine != nil) {
    @try {
      [_generatorEngine stop];
    } @catch (NSException *_) {}
    _sourceNode = nil;
    _generatorEngine = nil;
  }
}

#pragma mark - Persistent Continuous Full-Duplex Timing Session (Steps 3, 4, 5)

- (BOOL)startTimingSessionLocked:(NSError **)outError
                      failReason:(NSString **)outReason {
  if (_timingSessionActive.load() && _timingEngine != nil && _timingEngine.isRunning && _timingPlayer != nil) {
    return YES;
  }

  [self teardownTimingEngineLocked];

  if (![self ensureMeasurementAudioSessionLocked:outError]) {
    if (outReason) *outReason = (*outError).localizedDescription ?: @"Failed to activate measurement AVAudioSession.";
    return NO;
  }

  AVAudioEngine *engine = [[AVAudioEngine alloc] init];
  AVAudioPlayerNode *player = [[AVAudioPlayerNode alloc] init];
  [engine attachNode:player];

  AVAudioInputNode *inputNode = engine.inputNode;
  AVAudioFormat *hwFormat = [inputNode inputFormatForBus:0];
  AVAudioFormat *tapFormat = [inputNode outputFormatForBus:0];
  if (!hwFormat || hwFormat.sampleRate <= 0 || hwFormat.channelCount == 0 ||
      !tapFormat || tapFormat.sampleRate <= 0 || tapFormat.channelCount == 0) {
    if (outReason) *outReason = @"Hardware audio input is unavailable or has 0 channels.";
    return NO;
  }

  double sr = tapFormat.sampleRate;
  int actualRate = (int)std::round(sr);
  AVAudioFormat *stereoFmt = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:sr channels:2];
  [engine connect:player to:engine.mainMixerNode format:stereoFmt];

  __weak DSPAudioEngine *weakSelf = self;
  [inputNode installTapOnBus:0
                  bufferSize:512
                      format:nil
                       block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
    DSPAudioEngine *strongSelf = weakSelf;
    if (!strongSelf || !strongSelf->_timingSessionActive.load(std::memory_order_acquire)) return;

    std::shared_ptr<TimingCaptureSlot> slot;
    {
      std::lock_guard<std::mutex> slotLock(strongSelf->_timingSlotMutex);
      slot = strongSelf->_activeTimingSlot;
    }
    if (!slot || slot->aborted.load(std::memory_order_relaxed)) return;

    std::vector<float> monoChunk;
    if (!extractChannelZeroFloat(buffer, monoChunk) || monoChunk.empty()) return;

    int n = (int)monoChunk.size();
    int localClipped = 0;
    for (int i = 0; i < n; i++) {
      if (std::fabs(monoChunk[i]) >= 0.999f) localClipped++;
    }
    if (localClipped > 0) {
      slot->clippedCount.fetch_add(localClipped, std::memory_order_relaxed);
    }

    int curPos = slot->writePos.load(std::memory_order_relaxed);
    int cap = (int)slot->recorded.size();
    int toCopy = std::max(0, std::min(n, cap - curPos));
    if (toCopy > 0) {
      memcpy(slot->recorded.data() + curPos, monoChunk.data(), toCopy * sizeof(float));
      curPos += toCopy;
      slot->writePos.store(curPos, std::memory_order_release);
    }

    int preRollTarget = slot->preRollFrames.load(std::memory_order_relaxed);
    if (curPos >= preRollTarget && !slot->preRollSignaled.exchange(true)) {
      dispatch_semaphore_signal(slot->preRollSem);
    }

    int totalTarget = slot->targetTotalFrames.load(std::memory_order_acquire);
    if (slot->preRollSignaled.load(std::memory_order_relaxed) &&
        curPos >= totalTarget &&
        !slot->doneSignaled.exchange(true)) {
      dispatch_semaphore_signal(slot->doneSem);
    }
  }];

  _timingEngine = engine;
  _timingPlayer = player;
  _timingStereoFormat = stereoFmt;
  _timingSampleRate = actualRate;
  _timingSessionActive.store(true, std::memory_order_release);

  [engine prepare];
  if (![engine startAndReturnError:outError]) {
    _timingSessionActive.store(false, std::memory_order_release);
    [inputNode removeTapOnBus:0];
    _timingEngine = nil;
    _timingPlayer = nil;
    _timingStereoFormat = nil;
    if (outReason) *outReason = (*outError).localizedDescription ?: @"Failed to start full-duplex Timing AVAudioEngine.";
    return NO;
  }

  // Keep player node warm in play state so scheduled stimulus buffers emit immediately without cold-start drift
  [player play];

  AVAudioSession *sess = [AVAudioSession sharedInstance];
  _timingHardwareLatencyMs = (sess.inputLatency + sess.outputLatency + sess.IOBufferDuration) * 1000.0;
  return YES;
}

- (void)teardownTimingEngineLocked {
  _timingSessionActive.store(false, std::memory_order_release);
  {
    std::lock_guard<std::mutex> slotLock(_timingSlotMutex);
    if (_activeTimingSlot) {
      _activeTimingSlot->aborted.store(true);
      if (!_activeTimingSlot->preRollSignaled.exchange(true)) {
        dispatch_semaphore_signal(_activeTimingSlot->preRollSem);
      }
      if (!_activeTimingSlot->doneSignaled.exchange(true)) {
        dispatch_semaphore_signal(_activeTimingSlot->doneSem);
      }
      _activeTimingSlot.reset();
    }
  }
  if (_timingEngine != nil) {
    @try {
      if (_timingPlayer != nil) [_timingPlayer stop];
      [_timingEngine.inputNode removeTapOnBus:0];
      [_timingEngine stop];
    } @catch (NSException *_) {}
  }
  _timingPlayer = nil;
  _timingEngine = nil;
  _timingStereoFormat = nil;
}

- (void)stopTimingSessionInternal {
  std::lock_guard<std::mutex> lock(_engineMutex);
  [self teardownTimingEngineLocked];
}

RCT_EXPORT_METHOD(startTimingSession:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if ([AVAudioSession sharedInstance].recordPermission != AVAudioSessionRecordPermissionGranted) {
    reject(@"PERMISSION_DENIED", @"Microphone permission is required for acoustic timing session.", nil);
    return;
  }
  if (_isMeasuring.load()) {
    reject(@"MEASUREMENT_IN_PROGRESS", @"Another measurement is currently active.", nil);
    return;
  }

  [self stopLiveCaptureInternal];
  [self stopGeneratorInternal];

  @try {
    std::lock_guard<std::mutex> lock(_engineMutex);
    NSError *err = nil;
    NSString *reason = nil;
    if (![self startTimingSessionLocked:&err failReason:&reason]) {
      reject(@"TIMING_SESSION_ERROR", reason ?: @"Unable to start timing session.", err);
      return;
    }

    resolve(@{
      @"sampleRate": @(_timingSampleRate),
      @"hardwareLatencyMs": @(_timingHardwareLatencyMs)
    });
  } @catch (NSException *ex) {
    [self stopTimingSessionInternal];
    reject(@"TIMING_SESSION_EXCEPTION", ex.reason ?: @"Exception starting timing session", nil);
  }
}

RCT_EXPORT_METHOD(runTimingMeasurementInSession:(NSDictionary *)params
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if ([AVAudioSession sharedInstance].recordPermission != AVAudioSessionRecordPermissionGranted) {
    reject(@"PERMISSION_DENIED", @"Microphone permission is required for acoustic measurement.", nil);
    return;
  }

  bool expected = false;
  if (!_isMeasuring.compare_exchange_strong(expected, true)) {
    reject(@"MEASUREMENT_IN_PROGRESS", @"Another measurement is already active.", nil);
    return;
  }

  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
    @try {
      AVAudioPlayerNode *player = nil;
      AVAudioFormat *stereoFmt = nil;
      int actualRate = 48000;
      double sessionLatencyMs = 0.0;

      {
        std::lock_guard<std::mutex> lock(self->_engineMutex);
        NSError *err = nil;
        NSString *reason = nil;
        if (![self startTimingSessionLocked:&err failReason:&reason]) {
          self->_isMeasuring.store(false);
          reject(@"TIMING_SESSION_ERROR", reason ?: @"Timing session unavailable.", err);
          return;
        }
        player = self->_timingPlayer;
        stereoFmt = self->_timingStereoFormat;
        actualRate = self->_timingSampleRate;
        sessionLatencyMs = self->_timingHardwareLatencyMs;
      }

      NSString *leftB64 = params[@"stimulusLeftBase64"];
      NSString *rightB64 = params[@"stimulusRightBase64"] ?: leftB64;
      if (!leftB64 || leftB64.length == 0) {
        self->_isMeasuring.store(false);
        reject(@"INVALID_STIMULUS", @"Missing stimulusLeftBase64.", nil);
        return;
      }

      int preRollMs = params[@"preRollMs"] ? [params[@"preRollMs"] intValue] : 240;
      int postRollMs = params[@"postRollMs"] ? [params[@"postRollMs"] intValue] : 360;
      int requestedRate = params[@"sampleRate"] ? [params[@"sampleRate"] intValue] : actualRate;
      if (requestedRate <= 0) requestedRate = actualRate;

      NSData *leftData = [[NSData alloc] initWithBase64EncodedString:leftB64
                                                             options:NSDataBase64DecodingIgnoreUnknownCharacters];
      NSData *rightData = [[NSData alloc] initWithBase64EncodedString:rightB64
                                                              options:NSDataBase64DecodingIgnoreUnknownCharacters];
      int rawStimFrames = (int)std::min(leftData.length / sizeof(float), rightData.length / sizeof(float));
      if (!leftData || !rightData || rawStimFrames <= 0) {
        self->_isMeasuring.store(false);
        reject(@"INVALID_STIMULUS", @"Stimulus buffer is empty or invalid Base64.", nil);
        return;
      }

      std::vector<float> leftVec = resampleFloatBuffer(
          (const float *)leftData.bytes, rawStimFrames, requestedRate, actualRate);
      std::vector<float> rightVec = resampleFloatBuffer(
          (const float *)rightData.bytes, rawStimFrames, requestedRate, actualRate);
      int stimFrames = (int)std::min(leftVec.size(), rightVec.size());

      double sr = (double)actualRate;
      int preRollFrames = std::max(512, (int)((sr * preRollMs) / 1000.0));
      int postRollFrames = std::max(512, (int)((sr * postRollMs) / 1000.0));
      int maxCapacityFrames = preRollFrames + stimFrames + postRollFrames + actualRate;

      AVAudioPCMBuffer *playBuffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:stereoFmt
                                                                   frameCapacity:(AVAudioFrameCount)stimFrames];
      playBuffer.frameLength = (AVAudioFrameCount)stimFrames;
      memcpy(playBuffer.floatChannelData[0], leftVec.data(), stimFrames * sizeof(float));
      memcpy(playBuffer.floatChannelData[1], rightVec.data(), stimFrames * sizeof(float));

      auto slot = std::make_shared<TimingCaptureSlot>(
          maxCapacityFrames, preRollFrames, preRollFrames + stimFrames + postRollFrames);
      {
        std::lock_guard<std::mutex> slotLock(self->_timingSlotMutex);
        self->_activeTimingSlot = slot;
      }

      // 1. Capture pre-roll ambient noise floor on the already-running continuous input stream
      double preRollTimeoutSec = ((double)preRollFrames / sr) + 2.0;
      long preWait = dispatch_semaphore_wait(
          slot->preRollSem,
          dispatch_time(DISPATCH_TIME_NOW, (int64_t)(preRollTimeoutSec * NSEC_PER_SEC)));
      if (preWait != 0 || slot->aborted.load()) {
        {
          std::lock_guard<std::mutex> slotLock(self->_timingSlotMutex);
          if (self->_activeTimingSlot == slot) self->_activeTimingSlot.reset();
        }
        self->_isMeasuring.store(false);
        reject(@"CAPTURE_TIMEOUT", @"Timed out or interrupted during timing session pre-roll.", nil);
        return;
      }

      // 2. Schedule stimulus onto the active continuous AVAudioPlayerNode without restarting engine
      int actualPreRoll = slot->writePos.load(std::memory_order_acquire);
      int finalTargetFrames = std::min(maxCapacityFrames, actualPreRoll + stimFrames + postRollFrames);
      slot->targetTotalFrames.store(finalTargetFrames, std::memory_order_release);

      {
        std::lock_guard<std::mutex> lock(self->_engineMutex);
        if (!self->_timingSessionActive.load() || self->_timingPlayer == nil) {
          self->_isMeasuring.store(false);
          reject(@"TIMING_SESSION_INTERRUPTED", @"Timing session was stopped during measurement.", nil);
          return;
        }
        if (!player.isPlaying) {
          [player play];
        }
        [player scheduleBuffer:playBuffer
                        atTime:nil
                       options:AVAudioPlayerNodeBufferInterrupts
             completionHandler:nil];
      }

      // 3. Wait for full stimulus + post-roll capture while keeping engine running
      double playTimeoutSec = ((double)(stimFrames + postRollFrames) / sr) + 3.5;
      dispatch_semaphore_wait(
          slot->doneSem,
          dispatch_time(DISPATCH_TIME_NOW, (int64_t)(playTimeoutSec * NSEC_PER_SEC)));

      {
        std::lock_guard<std::mutex> slotLock(self->_timingSlotMutex);
        if (self->_activeTimingSlot == slot) {
          self->_activeTimingSlot.reset();
        }
      }

      if (slot->aborted.load()) {
        self->_isMeasuring.store(false);
        reject(@"TIMING_SESSION_INTERRUPTED", @"Timing session interrupted before completion.", nil);
        return;
      }

      int totalCaptured = std::min(finalTargetFrames, slot->writePos.load(std::memory_order_acquire));
      NSData *recData = [NSData dataWithBytes:slot->recorded.data()
                                       length:totalCaptured * sizeof(float)];
      NSString *recB64 = [recData base64EncodedStringWithOptions:0];

      self->_isMeasuring.store(false);
      resolve(@{
        @"recordedBase64": recB64,
        @"sampleRate": @(actualRate),
        @"preRollSamples": @(actualPreRoll),
        @"hardwareLatencyMs": @(sessionLatencyMs),
        @"clippedSamples": @(slot->clippedCount.load())
      });
    } @catch (NSException *ex) {
      {
        std::lock_guard<std::mutex> slotLock(self->_timingSlotMutex);
        self->_activeTimingSlot.reset();
      }
      self->_isMeasuring.store(false);
      reject(@"MEASUREMENT_EXCEPTION", ex.reason ?: @"Exception during session timing measurement", nil);
    }
  });
}

RCT_EXPORT_METHOD(stopTimingSession:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopTimingSessionInternal];
  resolve(@YES);
}

#pragma mark - Standalone Synchronized Full-Duplex Acoustic Measurement (Sweeps)

RCT_EXPORT_METHOD(runSynchronizedMeasurement:(NSDictionary *)params
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if ([AVAudioSession sharedInstance].recordPermission != AVAudioSessionRecordPermissionGranted) {
    reject(@"PERMISSION_DENIED", @"Microphone permission is required for acoustic measurement.", nil);
    return;
  }

  bool expected = false;
  if (!_isMeasuring.compare_exchange_strong(expected, true)) {
    reject(@"MEASUREMENT_IN_PROGRESS", @"Another measurement is already active.", nil);
    return;
  }

  [self stopTimingSessionInternal];
  [self stopLiveCaptureInternal];
  [self stopGeneratorInternal];

  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
    AVAudioEngine *engine = nil;
    AVAudioPlayerNode *player = nil;
    BOOL tapInstalled = NO;

    @try {
      NSError *err = nil;
      {
        std::lock_guard<std::mutex> lock(self->_engineMutex);
        if (![self ensureMeasurementAudioSessionLocked:&err]) {
          self->_isMeasuring.store(false);
          reject(@"AUDIO_SESSION_ERROR", err.localizedDescription ?: @"Session activation failed", err);
          return;
        }
      }

      NSString *leftB64 = params[@"stimulusLeftBase64"];
      NSString *rightB64 = params[@"stimulusRightBase64"] ?: leftB64;
      if (!leftB64 || leftB64.length == 0) {
        self->_isMeasuring.store(false);
        reject(@"INVALID_STIMULUS", @"Missing stimulusLeftBase64.", nil);
        return;
      }

      int preRollMs = params[@"preRollMs"] ? [params[@"preRollMs"] intValue] : 250;
      int postRollMs = params[@"postRollMs"] ? [params[@"postRollMs"] intValue] : 450;

      NSData *leftData = [[NSData alloc] initWithBase64EncodedString:leftB64
                                                             options:NSDataBase64DecodingIgnoreUnknownCharacters];
      NSData *rightData = [[NSData alloc] initWithBase64EncodedString:rightB64
                                                              options:NSDataBase64DecodingIgnoreUnknownCharacters];
      int rawStimFrames = (int)std::min(leftData.length / sizeof(float), rightData.length / sizeof(float));
      if (!leftData || !rightData || rawStimFrames <= 0) {
        self->_isMeasuring.store(false);
        reject(@"INVALID_STIMULUS", @"Stimulus buffer is empty or invalid Base64.", nil);
        return;
      }

      engine = [[AVAudioEngine alloc] init];
      player = [[AVAudioPlayerNode alloc] init];
      [engine attachNode:player];

      AVAudioInputNode *inputNode = engine.inputNode;
      AVAudioFormat *hwFormat = [inputNode inputFormatForBus:0];
      AVAudioFormat *tapFormat = [inputNode outputFormatForBus:0];
      if (!hwFormat || hwFormat.sampleRate <= 0 || hwFormat.channelCount == 0 ||
          !tapFormat || tapFormat.sampleRate <= 0 || tapFormat.channelCount == 0) {
        self->_isMeasuring.store(false);
        reject(@"INPUT_UNAVAILABLE", @"Hardware audio input is unavailable or has 0 channels.", nil);
        return;
      }

      double sr = tapFormat.sampleRate;
      int actualRate = (int)std::round(sr);
      int requestedRate = params[@"sampleRate"] ? [params[@"sampleRate"] intValue] : actualRate;
      if (requestedRate <= 0) requestedRate = actualRate;

      // Resample stimulus cleanly if hardware locked to 44.1 kHz (or 48 kHz) different from requestedRate
      std::vector<float> leftVec = resampleFloatBuffer(
          (const float *)leftData.bytes, rawStimFrames, requestedRate, actualRate);
      std::vector<float> rightVec = resampleFloatBuffer(
          (const float *)rightData.bytes, rawStimFrames, requestedRate, actualRate);
      int stimFrames = (int)std::min(leftVec.size(), rightVec.size());

      AVAudioFormat *stereoFmt = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:sr channels:2];
      [engine connect:player to:engine.mainMixerNode format:stereoFmt];

      int preRollFrames = std::max(512, (int)((sr * preRollMs) / 1000.0));
      int postRollFrames = std::max(512, (int)((sr * postRollMs) / 1000.0));
      int maxCapacityFrames = preRollFrames + stimFrames + postRollFrames + (int)sr;

      AVAudioPCMBuffer *playBuffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:stereoFmt
                                                                   frameCapacity:(AVAudioFrameCount)stimFrames];
      playBuffer.frameLength = (AVAudioFrameCount)stimFrames;
      memcpy(playBuffer.floatChannelData[0], leftVec.data(), stimFrames * sizeof(float));
      memcpy(playBuffer.floatChannelData[1], rightVec.data(), stimFrames * sizeof(float));

      // Pre-allocate fixed recording buffer so CoreAudio realtime tap performs zero heap reallocations
      auto recordedPtr = std::make_shared<std::vector<float>>(maxCapacityFrames, 0.0f);
      auto writePosPtr = std::make_shared<std::atomic<int>>(0);
      auto targetTotalPtr = std::make_shared<std::atomic<int>>(preRollFrames + stimFrames + postRollFrames);
      auto clippedPtr = std::make_shared<std::atomic<int>>(0);
      auto preRollSignaledPtr = std::make_shared<std::atomic<bool>>(false);
      auto doneSignaledPtr = std::make_shared<std::atomic<bool>>(false);
      auto tapActivePtr = std::make_shared<std::atomic<bool>>(true);

      dispatch_semaphore_t preRollSem = dispatch_semaphore_create(0);
      dispatch_semaphore_t doneSem = dispatch_semaphore_create(0);

      [inputNode installTapOnBus:0
                      bufferSize:512
                          format:nil
                           block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
        if (!tapActivePtr->load(std::memory_order_acquire)) return;

        std::vector<float> monoChunk;
        if (!extractChannelZeroFloat(buffer, monoChunk) || monoChunk.empty()) return;

        int n = (int)monoChunk.size();
        int localClipped = 0;
        for (int i = 0; i < n; i++) {
          if (std::fabs(monoChunk[i]) >= 0.999f) localClipped++;
        }
        if (localClipped > 0) {
          clippedPtr->fetch_add(localClipped, std::memory_order_relaxed);
        }

        int curPos = writePosPtr->load(std::memory_order_relaxed);
        int cap = (int)recordedPtr->size();
        int toCopy = std::max(0, std::min(n, cap - curPos));
        if (toCopy > 0) {
          memcpy(recordedPtr->data() + curPos, monoChunk.data(), toCopy * sizeof(float));
          curPos += toCopy;
          writePosPtr->store(curPos, std::memory_order_release);
        }

        if (curPos >= preRollFrames && !preRollSignaledPtr->exchange(true)) {
          dispatch_semaphore_signal(preRollSem);
        }

        int targetTotal = targetTotalPtr->load(std::memory_order_acquire);
        if (preRollSignaledPtr->load(std::memory_order_relaxed) &&
            curPos >= targetTotal &&
            !doneSignaledPtr->exchange(true)) {
          dispatch_semaphore_signal(doneSem);
        }
      }];
      tapInstalled = YES;

      [engine prepare];
      if (![engine startAndReturnError:&err]) {
        tapActivePtr->store(false);
        [inputNode removeTapOnBus:0];
        self->_isMeasuring.store(false);
        reject(@"ENGINE_START_FAILED", err.localizedDescription ?: @"Failed to start full-duplex AVAudioEngine", err);
        return;
      }

      // 1. Wait on non-realtime thread for pre-roll ambient noise floor capture
      double preRollTimeoutSec = ((double)preRollFrames / sr) + 2.0;
      long preWait = dispatch_semaphore_wait(
          preRollSem,
          dispatch_time(DISPATCH_TIME_NOW, (int64_t)(preRollTimeoutSec * NSEC_PER_SEC)));
      if (preWait != 0) {
        tapActivePtr->store(false);
        [inputNode removeTapOnBus:0];
        [engine stop];
        self->_isMeasuring.store(false);
        reject(@"CAPTURE_TIMEOUT", @"Timed out waiting for microphone pre-roll frames.", nil);
        return;
      }

      // 2. Schedule and trigger playback on the measurement queue (NEVER inside the CoreAudio input tap)
      int actualPreRoll = writePosPtr->load(std::memory_order_acquire);
      int finalTargetFrames = std::min(maxCapacityFrames, actualPreRoll + stimFrames + postRollFrames);
      targetTotalPtr->store(finalTargetFrames, std::memory_order_release);

      [player scheduleBuffer:playBuffer atTime:nil options:0 completionHandler:nil];
      [player play];

      // 3. Wait for full stimulus + post-roll capture
      double playTimeoutSec = ((double)(stimFrames + postRollFrames) / sr) + 3.5;
      dispatch_semaphore_wait(
          doneSem,
          dispatch_time(DISPATCH_TIME_NOW, (int64_t)(playTimeoutSec * NSEC_PER_SEC)));

      // 4. Stop tap and engine BEFORE reading recordedPtr
      tapActivePtr->store(false, std::memory_order_release);
      [player stop];
      [inputNode removeTapOnBus:0];
      tapInstalled = NO;
      [engine stop];

      int totalCaptured = std::min(finalTargetFrames, writePosPtr->load(std::memory_order_acquire));
      AVAudioSession *sess = [AVAudioSession sharedInstance];
      double hwLatencyMs = (sess.inputLatency + sess.outputLatency + sess.IOBufferDuration) * 1000.0;

      NSData *recData = [NSData dataWithBytes:recordedPtr->data()
                                       length:totalCaptured * sizeof(float)];
      NSString *recB64 = [recData base64EncodedStringWithOptions:0];

      self->_isMeasuring.store(false);
      resolve(@{
        @"recordedBase64": recB64,
        @"sampleRate": @(actualRate),
        @"preRollSamples": @(actualPreRoll),
        @"hardwareLatencyMs": @(hwLatencyMs),
        @"clippedSamples": @(clippedPtr->load())
      });
    } @catch (NSException *ex) {
      if (engine != nil) {
        @try {
          if (player != nil) [player stop];
          if (tapInstalled) [engine.inputNode removeTapOnBus:0];
          [engine stop];
        } @catch (NSException *_) {}
      }
      self->_isMeasuring.store(false);
      reject(@"MEASUREMENT_EXCEPTION", ex.reason ?: @"Exception during measurement", nil);
    }
  });
}

#pragma mark - Document Picker (.cal / .txt)

RCT_EXPORT_METHOD(pickCalibrationFile:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *rootVC = RCTPresentedViewController();
    if (!rootVC) {
      reject(@"NO_VIEW_CONTROLLER", @"No active view controller to present document picker.", nil);
      return;
    }

    if (self->_pickerResolve) {
      self->_pickerResolve(@{ @"cancelled": @YES });
    }
    self->_pickerResolve = resolve;
    self->_pickerReject = reject;

    UIDocumentPickerViewController *picker;
    if (@available(iOS 14.0, *)) {
      picker = [[UIDocumentPickerViewController alloc]
          initForOpeningContentTypes:@[ UTTypePlainText, UTTypeData, UTTypeItem ]];
    } else {
      picker = [[UIDocumentPickerViewController alloc]
          initWithDocumentTypes:@[ @"public.plain-text", @"public.data", @"public.item" ]
                         inMode:UIDocumentPickerModeImport];
    }
    picker.delegate = self;
    picker.allowsMultipleSelection = NO;
    [rootVC presentViewController:picker animated:YES completion:nil];
  });
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller
    didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  RCTPromiseResolveBlock resolve = _pickerResolve;
  RCTPromiseRejectBlock reject = _pickerReject;
  _pickerResolve = nil;
  _pickerReject = nil;
  if (!resolve) return;

  NSURL *url = urls.firstObject;
  if (!url) {
    resolve(@{ @"cancelled": @YES });
    return;
  }

  BOOL accessed = [url startAccessingSecurityScopedResource];
  NSError *err = nil;
  NSString *content = [NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:&err];
  if (!content) {
    content = [NSString stringWithContentsOfURL:url encoding:NSISOLatin1StringEncoding error:&err];
  }
  if (accessed) {
    [url stopAccessingSecurityScopedResource];
  }

  if (!content) {
    if (reject) reject(@"CAL_READ_ERROR", err.localizedDescription ?: @"Unable to decode calibration text file", err);
    return;
  }

  resolve(@{
    @"cancelled": @NO,
    @"fileName": url.lastPathComponent ?: @"calibration.cal",
    @"content": content
  });
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
  RCTPromiseResolveBlock resolve = _pickerResolve;
  _pickerResolve = nil;
  _pickerReject = nil;
  if (resolve) {
    resolve(@{ @"cancelled": @YES });
  }
}

#pragma mark - PDF Saving & Native Share Sheet

RCT_EXPORT_METHOD(exportPdfFile:(NSDictionary *)params
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSString *rawName = params[@"fileName"] ?: @"DSPCorrectionPro_Report.pdf";
  NSString *pdfB64 = params[@"pdfBase64"];
  NSString *mode = params[@"mode"] ?: @"save";

  if (!pdfB64 || pdfB64.length == 0) {
    reject(@"INVALID_PDF", @"Missing pdfBase64 content.", nil);
    return;
  }

  NSData *pdfData = [[NSData alloc] initWithBase64EncodedString:pdfB64
                                                        options:NSDataBase64DecodingIgnoreUnknownCharacters];
  if (!pdfData || pdfData.length == 0) {
    reject(@"INVALID_PDF", @"Could not decode PDF Base64 data.", nil);
    return;
  }

  NSArray<NSString *> *docPaths = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
  NSString *reportsDir = [docPaths.firstObject stringByAppendingPathComponent:@"Reports"];
  [[NSFileManager defaultManager] createDirectoryAtPath:reportsDir
                            withIntermediateDirectories:YES
                                             attributes:nil
                                                  error:nil];

  // Strip .pdf suffix before sanitizing, allow alphanumeric + '-' + '_', then append clean '.pdf'
  NSString *baseName = rawName;
  if ([baseName.lowercaseString hasSuffix:@".pdf"]) {
    baseName = [baseName substringToIndex:baseName.length - 4];
  }
  NSMutableCharacterSet *allowed = [NSMutableCharacterSet alphanumericCharacterSet];
  [allowed addCharactersInString:@"-_"];
  NSString *safeBase = [[baseName componentsSeparatedByCharactersInSet:[allowed invertedSet]]
                        componentsJoinedByString:@"_"];
  if (safeBase.length == 0) {
    safeBase = @"DSPCorrectionPro_Report";
  }
  NSString *safeName = [safeBase stringByAppendingString:@".pdf"];

  NSString *filePath = [reportsDir stringByAppendingPathComponent:safeName];
  NSError *writeErr = nil;
  if (![pdfData writeToFile:filePath options:NSDataWritingAtomic error:&writeErr]) {
    reject(@"PDF_WRITE_ERROR", writeErr.localizedDescription ?: @"Could not write PDF file", writeErr);
    return;
  }

  if ([mode isEqualToString:@"share"]) {
    dispatch_async(dispatch_get_main_queue(), ^{
      UIViewController *rootVC = RCTPresentedViewController();
      if (!rootVC) {
        resolve(@{ @"savedPath": filePath, @"shared": @NO });
        return;
      }
      NSURL *fileURL = [NSURL fileURLWithPath:filePath];
      UIActivityViewController *activityVC =
          [[UIActivityViewController alloc] initWithActivityItems:@[ fileURL ]
                                            applicationActivities:nil];
      if (activityVC.popoverPresentationController) {
        activityVC.popoverPresentationController.sourceView = rootVC.view;
        activityVC.popoverPresentationController.sourceRect =
            CGRectMake(CGRectGetMidX(rootVC.view.bounds), CGRectGetMidY(rootVC.view.bounds), 1, 1);
      }
      [rootVC presentViewController:activityVC animated:YES completion:^{
        resolve(@{ @"savedPath": filePath, @"shared": @YES });
      }];
    });
  } else {
    resolve(@{ @"savedPath": filePath, @"shared": @NO });
  }
}

@end
