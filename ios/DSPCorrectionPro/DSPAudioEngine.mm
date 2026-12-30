#import "DSPAudioEngine.h"
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <React/RCTUtils.h>
#include <atomic>
#include <cmath>
#include <vector>
#include <algorithm>

@interface DSPAudioEngine () <UIDocumentPickerDelegate>
@end

@implementation DSPAudioEngine {
  BOOL _hasListeners;
  NSString *_preferredInputUid;

  // Live capture engine
  AVAudioEngine *_captureEngine;
  BOOL _isCapturing;
  std::vector<float> _captureAccum;
  int _targetHopSize;

  // Real-time continuous signal generator engine
  AVAudioEngine *_generatorEngine;
  AVAudioSourceNode *_sourceNode;
  BOOL _isGenerating;
  std::atomic<int> _genType; // 0 = pink, 1 = white, 2 = sine
  std::atomic<double> _genFreqHz;
  std::atomic<double> _genVolume;
  std::atomic<int> _genChannel; // 0 = stereo, 1 = left, 2 = right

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
    _hasListeners = NO;
    _isCapturing = NO;
    _isGenerating = NO;
    _isMeasuring.store(false);
    _genType.store(0);
    _genFreqHz.store(1000.0);
    _genVolume.store(0.5);
    _genChannel.store(0);

    [[NSNotificationCenter defaultCenter]
        addObserver:self
           selector:@selector(handleRouteChange:)
               name:AVAudioSessionRouteChangeNotification
             object:nil];
  }
  return self;
}

- (void)dealloc {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self stopLiveCaptureInternal];
  [self stopGeneratorInternal];
}

- (NSArray<NSString *> *)supportedEvents {
  return @[ @"onAudioFrame", @"onAudioRouteChanged", @"onAudioError" ];
}

- (void)startObserving {
  _hasListeners = YES;
}

- (void)stopObserving {
  _hasListeners = NO;
}

- (void)handleRouteChange:(NSNotification *)notification {
  if (_hasListeners) {
    [self sendEventWithName:@"onAudioRouteChanged" body:[self buildRouteInfoDict]];
  }
}

#pragma mark - Audio Session Setup (Measurement Mode)

- (BOOL)configureMeasurementAudioSession:(NSError **)outError {
  AVAudioSession *session = [AVAudioSession sharedInstance];
  AVAudioSessionCategoryOptions options =
      AVAudioSessionCategoryOptionDefaultToSpeaker |
      AVAudioSessionCategoryOptionAllowBluetooth |
      AVAudioSessionCategoryOptionAllowBluetoothA2DP;

  // AVAudioSessionModeMeasurement disables iOS AGC, voice EQ, and low-frequency HPF
  if (![session setCategory:AVAudioSessionCategoryPlayAndRecord
                       mode:AVAudioSessionModeMeasurement
                    options:options
                      error:outError]) {
    return NO;
  }

  [session setPreferredSampleRate:48000.0 error:nil];
  [session setPreferredIOBufferDuration:0.0053 error:nil]; // ~256 frames @ 48 kHz

  if (_preferredInputUid != nil) {
    for (AVAudioSessionPortDescription *port in session.availableInputs) {
      if ([port.UID isEqualToString:_preferredInputUid]) {
        [session setPreferredInput:port error:nil];
        break;
      }
    }
  }

  return [session setActive:YES error:outError];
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
  [self configureMeasurementAudioSession:nil];
  resolve([self buildRouteInfoDict]);
}

RCT_EXPORT_METHOD(selectInputDevice:(NSString *)deviceId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  AVAudioSession *session = [AVAudioSession sharedInstance];
  [self configureMeasurementAudioSession:nil];

  if (deviceId == nil || deviceId.length == 0 || [deviceId isEqualToString:@"default"]) {
    _preferredInputUid = nil;
    [session setPreferredInput:nil error:nil];
  } else {
    _preferredInputUid = deviceId;
    for (AVAudioSessionPortDescription *port in session.availableInputs) {
      if ([port.UID isEqualToString:deviceId]) {
        [session setPreferredInput:port error:nil];
        break;
      }
    }
  }

  NSDictionary *info = [self buildRouteInfoDict];
  if (_hasListeners) {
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

  for (NSUInteger i = 0; i < available.count; i++) {
    AVAudioSessionPortDescription *p = available[i];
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

  AVAudioSessionPortDescription *activeIn = session.currentRoute.inputs.firstObject ?: available.firstObject;
  NSString *selId = activeIn.UID ?: @"default";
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
  if (_isMeasuring.load()) {
    reject(@"ENGINE_BUSY", @"Synchronized acoustic measurement is running.", nil);
    return;
  }

  [self stopLiveCaptureInternal];

  NSError *err = nil;
  if (![self configureMeasurementAudioSession:&err]) {
    reject(@"AUDIO_SESSION_ERROR", err.localizedDescription ?: @"Failed to configure AVAudioSession", err);
    return;
  }

  _targetHopSize = std::max(512, std::min(8192, hopSize));
  _captureAccum.clear();
  _captureAccum.reserve(_targetHopSize * 2);

  _captureEngine = [[AVAudioEngine alloc] init];
  AVAudioInputNode *inputNode = _captureEngine.inputNode;
  AVAudioFormat *hwFormat = [inputNode inputFormatForBus:0];
  double sampleRate = hwFormat.sampleRate > 0 ? hwFormat.sampleRate : 48000.0;

  AVAudioFormat *monoFloatFormat = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatFloat32
                                                                    sampleRate:sampleRate
                                                                      channels:1
                                                                   interleaved:NO];

  __weak DSPAudioEngine *weakSelf = self;
  [inputNode installTapOnBus:0
                  bufferSize:1024
                      format:monoFloatFormat
                       block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
    DSPAudioEngine *strongSelf = weakSelf;
    if (!strongSelf || !strongSelf->_isCapturing) return;

    const float *channelData = buffer.floatChannelData[0];
    if (!channelData) return;
    AVAudioFrameCount frameLength = buffer.frameLength;

    strongSelf->_captureAccum.insert(
        strongSelf->_captureAccum.end(),
        channelData,
        channelData + frameLength);

    while ((int)strongSelf->_captureAccum.size() >= strongSelf->_targetHopSize) {
      int hop = strongSelf->_targetHopSize;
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

      if (strongSelf->_hasListeners) {
        double tsMs = [[NSProcessInfo processInfo] systemUptime] * 1000.0;
        [strongSelf sendEventWithName:@"onAudioFrame"
                                 body:@{
                                   @"pcmBase64": b64,
                                   @"sampleRate": @((int)std::round(sampleRate)),
                                   @"clippedSamples": @(clipped),
                                   @"timestampMs": @(tsMs)
                                 }];
      }
    }
  }];

  [_captureEngine prepare];
  if (![_captureEngine startAndReturnError:&err]) {
    [inputNode removeTapOnBus:0];
    _captureEngine = nil;
    reject(@"CAPTURE_START_ERROR", err.localizedDescription ?: @"Unable to start AVAudioEngine", err);
    return;
  }

  _isCapturing = YES;
  resolve(@{
    @"sampleRate": @((int)std::round(sampleRate)),
    @"isUnprocessed": @YES
  });
}

RCT_EXPORT_METHOD(stopLiveCapture:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopLiveCaptureInternal];
  resolve(@YES);
}

- (void)stopLiveCaptureInternal {
  _isCapturing = NO;
  if (_captureEngine != nil) {
    [_captureEngine.inputNode removeTapOnBus:0];
    [_captureEngine stop];
    _captureEngine = nil;
  }
  _captureAccum.clear();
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
  if (_isGenerating) {
    resolve(@YES);
    return;
  }

  NSError *err = nil;
  if (![self configureMeasurementAudioSession:&err]) {
    reject(@"AUDIO_SESSION_ERROR", err.localizedDescription ?: @"Audio session failed", err);
    return;
  }

  double sr = [AVAudioSession sharedInstance].sampleRate;
  if (sr <= 0) sr = 48000.0;

  _generatorEngine = [[AVAudioEngine alloc] init];
  AVAudioFormat *stereoFormat = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:sr channels:2];

  // Real-time thread-safe synthesis state captured by value inside render block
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
    reject(@"GEN_START_ERROR", err.localizedDescription ?: @"Failed to start generator", err);
    return;
  }

  _isGenerating = YES;
  resolve(@YES);
}

RCT_EXPORT_METHOD(updateSignalGenerator:(NSDictionary *)config
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self applyGeneratorConfig:config];
  resolve(@YES);
}

RCT_EXPORT_METHOD(stopSignalGenerator:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopGeneratorInternal];
  resolve(@YES);
}

- (void)stopGeneratorInternal {
  _isGenerating = NO;
  if (_generatorEngine != nil) {
    [_generatorEngine stop];
    _sourceNode = nil;
    _generatorEngine = nil;
  }
}

#pragma mark - Synchronized Full-Duplex Acoustic Measurement

RCT_EXPORT_METHOD(runSynchronizedMeasurement:(NSDictionary *)params
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  bool expected = false;
  if (!_isMeasuring.compare_exchange_strong(expected, true)) {
    reject(@"MEASUREMENT_IN_PROGRESS", @"Another measurement is already active.", nil);
    return;
  }

  [self stopLiveCaptureInternal];
  [self stopGeneratorInternal];

  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
    @try {
      NSError *err = nil;
      if (![self configureMeasurementAudioSession:&err]) {
        self->_isMeasuring.store(false);
        reject(@"AUDIO_SESSION_ERROR", err.localizedDescription ?: @"Session activation failed", err);
        return;
      }

      NSString *leftB64 = params[@"stimulusLeftBase64"];
      NSString *rightB64 = params[@"stimulusRightBase64"] ?: leftB64;
      int preRollMs = params[@"preRollMs"] ? [params[@"preRollMs"] intValue] : 250;
      int postRollMs = params[@"postRollMs"] ? [params[@"postRollMs"] intValue] : 450;

      NSData *leftData = [[NSData alloc] initWithBase64EncodedString:leftB64 options:0];
      NSData *rightData = [[NSData alloc] initWithBase64EncodedString:rightB64 options:0];
      int stimFrames = (int)std::min(leftData.length / sizeof(float), rightData.length / sizeof(float));
      if (stimFrames <= 0) {
        self->_isMeasuring.store(false);
        reject(@"INVALID_STIMULUS", @"Stimulus buffer is empty.", nil);
        return;
      }

      AVAudioEngine *engine = [[AVAudioEngine alloc] init];
      AVAudioPlayerNode *player = [[AVAudioPlayerNode alloc] init];
      [engine attachNode:player];

      AVAudioInputNode *inputNode = engine.inputNode;
      double sr = [inputNode inputFormatForBus:0].sampleRate;
      if (sr <= 0) sr = 48000.0;

      AVAudioFormat *stereoFmt = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:sr channels:2];
      AVAudioFormat *monoFmt = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:sr channels:1];
      [engine connect:player to:engine.mainMixerNode format:stereoFmt];

      int preRollFrames = std::max(512, (int)((sr * preRollMs) / 1000.0));
      int postRollFrames = std::max(512, (int)((sr * postRollMs) / 1000.0));
      int totalRecordFrames = preRollFrames + stimFrames + postRollFrames;

      AVAudioPCMBuffer *playBuffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:stereoFmt
                                                                   frameCapacity:(AVAudioFrameCount)stimFrames];
      playBuffer.frameLength = (AVAudioFrameCount)stimFrames;
      memcpy(playBuffer.floatChannelData[0], leftData.bytes, stimFrames * sizeof(float));
      memcpy(playBuffer.floatChannelData[1], rightData.bytes, stimFrames * sizeof(float));

      __block std::vector<float> recorded;
      recorded.reserve(totalRecordFrames + 2048);
      __block int clipped = 0;
      __block BOOL playbackTriggered = NO;
      __block int actualPreRoll = preRollFrames;
      dispatch_semaphore_t doneSem = dispatch_semaphore_create(0);

      [inputNode installTapOnBus:0
                      bufferSize:512
                          format:monoFmt
                           block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
        const float *src = buffer.floatChannelData[0];
        AVAudioFrameCount n = buffer.frameLength;
        for (AVAudioFrameCount i = 0; i < n; i++) {
          if (std::fabs(src[i]) >= 0.999f) clipped++;
        }
        recorded.insert(recorded.end(), src, src + n);

        if (!playbackTriggered && (int)recorded.size() >= preRollFrames) {
          playbackTriggered = YES;
          actualPreRoll = (int)recorded.size();
          [player scheduleBuffer:playBuffer atTime:nil options:0 completionHandler:nil];
          [player play];
        }

        if (playbackTriggered && (int)recorded.size() >= actualPreRoll + stimFrames + postRollFrames) {
          dispatch_semaphore_signal(doneSem);
        }
      }];

      [engine prepare];
      if (![engine startAndReturnError:&err]) {
        [inputNode removeTapOnBus:0];
        self->_isMeasuring.store(false);
        reject(@"ENGINE_START_FAILED", err.localizedDescription ?: @"Failed to start full-duplex AVAudioEngine", err);
        return;
      }

      double timeoutSec = ((double)totalRecordFrames / sr) + 4.0;
      dispatch_semaphore_wait(doneSem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(timeoutSec * NSEC_PER_SEC)));

      [player stop];
      [inputNode removeTapOnBus:0];
      [engine stop];

      AVAudioSession *sess = [AVAudioSession sharedInstance];
      double hwLatencyMs = (sess.inputLatency + sess.outputLatency + sess.IOBufferDuration) * 1000.0;

      NSData *recData = [NSData dataWithBytes:recorded.data() length:recorded.size() * sizeof(float)];
      NSString *recB64 = [recData base64EncodedStringWithOptions:0];

      self->_isMeasuring.store(false);
      resolve(@{
        @"recordedBase64": recB64,
        @"sampleRate": @((int)std::round(sr)),
        @"preRollSamples": @(actualPreRoll),
        @"hardwareLatencyMs": @(hwLatencyMs),
        @"clippedSamples": @(clipped)
      });
    } @catch (NSException *ex) {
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
    content = [NSString stringWithContentsOfURL:url encoding:NSASCIIStringEncoding error:&err];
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

  if (!pdfB64) {
    reject(@"INVALID_PDF", @"Missing pdfBase64 content.", nil);
    return;
  }

  NSData *pdfData = [[NSData alloc] initWithBase64EncodedString:pdfB64 options:0];
  NSArray<NSString *> *docPaths = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
  NSString *reportsDir = [docPaths.firstObject stringByAppendingPathComponent:@"Reports"];
  [[NSFileManager defaultManager] createDirectoryAtPath:reportsDir
                            withIntermediateDirectories:YES
                                             attributes:nil
                                                  error:nil];

  NSString *safeName = [[rawName componentsSeparatedByCharactersInSet:
                         [[NSCharacterSet alphanumericCharacterSet] invertedSet]]
                        componentsJoinedByString:@"_"];
  if (![safeName.lowercaseString hasSuffix:@".pdf"]) {
    safeName = [safeName stringByAppendingString:@".pdf"];
  }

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
