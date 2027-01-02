package com.dspcorrectionpro.audio

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

class DSPAudioEngineModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext),
    LifecycleEventListener,
    PermissionListener {

    companion object {
        const val NAME = "DSPAudioEngine"
        private const val REQ_RECORD_AUDIO = 4101
        private const val REQ_PICK_CAL_FILE = 4102
    }

    private val audioManager: AudioManager =
        reactContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile private var preferredInputDeviceId: Int? = null

    // Live capture thread state
    private val isCapturing = AtomicBoolean(false)
    @Volatile private var captureThread: Thread? = null
    @Volatile private var activeAudioRecord: AudioRecord? = null

    // Continuous signal generator state
    private data class GeneratorParams(
        val type: String,
        val frequencyHz: Double,
        val volume: Double,
        val channel: String
    )

    private val isGenerating = AtomicBoolean(false)
    private val generatorParams = AtomicReference(GeneratorParams("pink", 1000.0, 0.5, "stereo"))
    @Volatile private var generatorThread: Thread? = null
    @Volatile private var activeGeneratorTrack: AudioTrack? = null

    // Persistent continuous full-duplex Timing Session state (Steps 3, 4, 5)
    private class TimingCaptureSlot(
        capacity: Int,
        val preRollFrames: Int,
        initialTargetFrames: Int
    ) {
        val recorded = FloatArray(capacity)
        val writePos = AtomicInteger(0)
        val targetTotalFrames = AtomicInteger(initialTargetFrames)
        val clippedCount = AtomicInteger(0)
        val preRollSignaled = AtomicBoolean(false)
        val doneSignaled = AtomicBoolean(false)
        val aborted = AtomicBoolean(false)
        val preRollLatch = CountDownLatch(1)
        val doneLatch = CountDownLatch(1)
    }

    private class TimingPlaySlot(val interleaved: FloatArray) {
        var offsetFloats: Int = 0
    }

    private val timingSessionLock = Any()
    private val timingSessionActive = AtomicBoolean(false)
    @Volatile private var timingRecord: AudioRecord? = null
    @Volatile private var timingTrack: AudioTrack? = null
    @Volatile private var timingCaptureThread: Thread? = null
    @Volatile private var timingPlayThread: Thread? = null
    @Volatile private var timingSampleRate: Int = 48000
    @Volatile private var timingHardwareLatencyMs: Double = 0.0
    private val activeTimingCaptureSlot = AtomicReference<TimingCaptureSlot?>(null)
    private val activeTimingPlaySlot = AtomicReference<TimingPlaySlot?>(null)

    // Synchronized measurement lock
    private val isMeasuring = AtomicBoolean(false)

    // AudioFocus handling for phone calls / system audio interruptions
    private var audioFocusRequest: AudioFocusRequest? = null
    private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS ||
            focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
        ) {
            val wasActive = isCapturing.get() || isGenerating.get() || timingSessionActive.get()
            stopTimingSessionInternal()
            stopLiveCaptureInternal()
            stopSignalGeneratorInternal()
            if (wasActive) {
                emitError("Audio interrupted by system or incoming call. Re-focus tab to resume.")
            }
        }
    }

    // Pending permission & file picker promises
    private var pendingPermissionPromise: Promise? = null
    private var pendingFilePickerPromise: Promise? = null

    private val deviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
            // Re-bind live AudioRecord / Timing AudioRecord if an external mic was plugged in
            val target = resolveActiveInputDevice()
            if (target != null) {
                activeAudioRecord?.let { rec ->
                    try { rec.setPreferredDevice(target) } catch (_: Exception) {}
                }
                timingRecord?.let { rec ->
                    try { rec.setPreferredDevice(target) } catch (_: Exception) {}
                }
            }
            emitRouteChange()
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
            val currentPref = preferredInputDeviceId
            if (currentPref != null && removedDevices != null) {
                if (removedDevices.any { it.id == currentPref }) {
                    preferredInputDeviceId = null
                }
            }
            val target = resolveActiveInputDevice()
            activeAudioRecord?.let { rec ->
                try { rec.setPreferredDevice(target) } catch (_: Exception) {}
            }
            timingRecord?.let { rec ->
                try { rec.setPreferredDevice(target) } catch (_: Exception) {}
            }
            emitRouteChange()
        }
    }

    private val activityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity?,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
            if (requestCode != REQ_PICK_CAL_FILE) return
            val promise = pendingFilePickerPromise ?: return
            pendingFilePickerPromise = null

            if (resultCode != Activity.RESULT_OK || data?.data == null) {
                val res = Arguments.createMap().apply {
                    putBoolean("cancelled", true)
                }
                promise.resolve(res)
                return
            }

            val uri: Uri = data.data!!
            try {
                val fileName = queryDisplayName(uri) ?: (uri.lastPathSegment ?: "calibration.cal")
                val content = reactContext.contentResolver.openInputStream(uri)?.use { stream ->
                    stream.bufferedReader(Charsets.UTF_8).readText()
                } ?: throw IllegalStateException("Unable to open selected calibration file stream.")

                val res = Arguments.createMap().apply {
                    putBoolean("cancelled", false)
                    putString("fileName", fileName)
                    putString("content", content)
                }
                promise.resolve(res)
            } catch (e: Exception) {
                promise.reject("CAL_FILE_READ_ERROR", e.message ?: "Failed to read calibration file", e)
            }
        }
    }

    init {
        reactContext.addLifecycleEventListener(this)
        reactContext.addActivityEventListener(activityEventListener)
        audioManager.registerAudioDeviceCallback(deviceCallback, mainHandler)
    }

    override fun getName(): String = NAME

    @ReactMethod
    fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun requestMicrophonePermission(promise: Promise) {
        val granted = ContextCompat.checkSelfPermission(
            reactContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (granted) {
            promise.resolve(true)
            return
        }

        val activity = currentActivity as? PermissionAwareActivity
        if (activity == null) {
            promise.resolve(false)
            return
        }

        pendingPermissionPromise?.resolve(false)
        pendingPermissionPromise = promise
        val perms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.RECORD_AUDIO)
        }
        activity.requestPermissions(perms, REQ_RECORD_AUDIO, this)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray
    ): Boolean {
        if (requestCode != REQ_RECORD_AUDIO) return false
        val promise = pendingPermissionPromise
        pendingPermissionPromise = null
        val audioIndex = permissions.indexOf(Manifest.permission.RECORD_AUDIO)
        val granted = if (audioIndex >= 0 && audioIndex < grantResults.size) {
            grantResults[audioIndex] == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
        }
        promise?.resolve(granted)
        return true
    }

    @ReactMethod
    fun getAudioRouteInfo(promise: Promise) {
        try {
            promise.resolve(buildRouteInfoMap())
        } catch (e: Exception) {
            promise.reject("ROUTE_INFO_ERROR", e.message ?: "Failed to query audio devices", e)
        }
    }

    @ReactMethod
    fun selectInputDevice(deviceId: String?, promise: Promise) {
        try {
            preferredInputDeviceId = if (deviceId.isNullOrBlank() || deviceId == "default") {
                null
            } else {
                deviceId.toIntOrNull()
            }

            val targetDevice = resolveActiveInputDevice()
            activeAudioRecord?.let { rec ->
                try { rec.setPreferredDevice(targetDevice) } catch (_: Exception) {}
            }
            timingRecord?.let { rec ->
                try { rec.setPreferredDevice(targetDevice) } catch (_: Exception) {}
            }

            val info = buildRouteInfoMap()
            emitEvent("onAudioRouteChanged", buildRouteInfoMap())
            promise.resolve(info)
        } catch (e: Exception) {
            promise.reject("SELECT_INPUT_ERROR", e.message ?: "Failed to select input device", e)
        }
    }

    @ReactMethod
    fun startLiveCapture(hopSize: Int, promise: Promise) {
        if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            promise.reject("PERMISSION_DENIED", "Microphone permission is required for audio capture.")
            return
        }
        if (isMeasuring.get()) {
            promise.reject("ENGINE_BUSY", "Synchronized acoustic measurement is currently running.")
            return
        }

        stopTimingSessionInternal()
        stopLiveCaptureInternal()
        requestAudioFocusIfNeeded()

        val preferredRate = resolveHardwareSampleRate()
        val safeHop = max(512, min(8192, hopSize))
        val (record, usedUnprocessed) = createBestAudioRecordWithFallback(preferredRate, safeHop * 4)
            ?: run {
                promise.reject(
                    "AUDIO_RECORD_INIT_FAILED",
                    "Could not initialize Android AudioRecord hardware stream."
                )
                return
            }

        val targetInput = resolveActiveInputDevice()
        if (targetInput != null) {
            try {
                record.setPreferredDevice(targetInput)
            } catch (_: Exception) {}
        }

        activeAudioRecord = record
        isCapturing.set(true)

        captureThread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val floatBuf = FloatArray(safeHop)
            val byteBuf = ByteBuffer.allocate(safeHop * 4).order(ByteOrder.LITTLE_ENDIAN)

            try {
                record.startRecording()
                if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                    emitError("Microphone failed to enter recording state.")
                    return@Thread
                }

                while (isCapturing.get()) {
                    var offset = 0
                    var stalled = false
                    while (offset < safeHop && isCapturing.get()) {
                        val read = record.read(
                            floatBuf,
                            offset,
                            safeHop - offset,
                            AudioRecord.READ_BLOCKING
                        )
                        if (read > 0) {
                            offset += read
                        } else {
                            stalled = true
                            break
                        }
                    }

                    if (stalled) {
                        if (isCapturing.get()) {
                            emitError("Microphone stream ended or USB device disconnected.")
                        }
                        break
                    }

                    if (offset == safeHop && isCapturing.get()) {
                        var clipped = 0
                        byteBuf.clear()
                        val fb = byteBuf.asFloatBuffer()
                        for (i in 0 until safeHop) {
                            val s = floatBuf[i]
                            if (abs(s) >= 0.999f) clipped++
                            fb.put(s)
                        }
                        val encoded = Base64.encodeToString(byteBuf.array(), Base64.NO_WRAP)
                        val payload = Arguments.createMap().apply {
                            putString("pcmBase64", encoded)
                            putInt("sampleRate", record.sampleRate)
                            putInt("clippedSamples", clipped)
                            putDouble("timestampMs", System.nanoTime() / 1_000_000.0)
                        }
                        emitEvent("onAudioFrame", payload)
                    }
                }
            } catch (e: Exception) {
                if (isCapturing.get()) {
                    emitError("Audio capture interrupted: ${e.message}")
                }
            } finally {
                isCapturing.set(false)
                if (activeAudioRecord === record) {
                    activeAudioRecord = null
                }
                try {
                    if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                        record.stop()
                    }
                } catch (_: Exception) {}
                try {
                    record.release()
                } catch (_: Exception) {}
            }
        }, "DSPLiveCaptureThread").also { it.start() }

        val res = Arguments.createMap().apply {
            putInt("sampleRate", record.sampleRate)
            putBoolean("isUnprocessed", usedUnprocessed)
        }
        promise.resolve(res)
    }

    @ReactMethod
    fun stopLiveCapture(promise: Promise) {
        stopLiveCaptureInternal()
        abandonAudioFocusIfIdle()
        promise.resolve(true)
    }

    @Synchronized
    private fun stopLiveCaptureInternal() {
        isCapturing.set(false)
        // Stop AudioRecord BEFORE joining so READ_BLOCKING unblocks immediately without stalling 500ms
        val rec = activeAudioRecord
        if (rec != null) {
            try {
                if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    rec.stop()
                }
            } catch (_: Exception) {}
        }
        captureThread?.let { thread ->
            if (thread !== Thread.currentThread()) {
                try {
                    thread.join(800)
                } catch (_: InterruptedException) {}
            }
        }
        captureThread = null
    }

    @ReactMethod
    fun startSignalGenerator(config: ReadableMap, promise: Promise) {
        val type = config.getString("type") ?: "pink"
        val freq = if (config.hasKey("frequencyHz")) config.getDouble("frequencyHz") else 1000.0
        val vol = if (config.hasKey("volume")) config.getDouble("volume") else 0.5
        val ch = config.getString("channel") ?: "stereo"

        generatorParams.set(
            GeneratorParams(
                type = type,
                frequencyHz = freq.coerceIn(20.0, 20000.0),
                volume = vol.coerceIn(0.0, 1.0),
                channel = ch
            )
        )

        if (isGenerating.get() && activeGeneratorTrack != null) {
            promise.resolve(true)
            return
        }

        stopTimingSessionInternal()
        stopSignalGeneratorInternal()
        requestAudioFocusIfNeeded()

        val sampleRate = resolveHardwareSampleRate()
        val framesPerChunk = 1024
        val minBytes = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_STEREO,
            AudioFormat.ENCODING_PCM_FLOAT
        )
        val bufferBytes = max(minBytes, framesPerChunk * 2 * 4 * 2)

        val track = try {
            buildLowLatencyStereoTrack(sampleRate, bufferBytes)
        } catch (e: Exception) {
            promise.reject("AUDIO_TRACK_INIT_FAILED", e.message ?: "Failed to create AudioTrack", e)
            return
        }

        activeGeneratorTrack = track
        isGenerating.set(true)

        generatorThread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val stereoBuf = FloatArray(framesPerChunk * 2)

            var b0 = 0.0
            var b1 = 0.0
            var b2 = 0.0
            var b3 = 0.0
            var b4 = 0.0
            var b5 = 0.0
            var b6 = 0.0

            var rngState = System.nanoTime() or 1L
            var phase = 0.0
            var smoothedGain = 0.0

            fun nextWhite(): Double {
                var x = rngState
                x = x xor (x ushr 12)
                x = x xor (x shl 25)
                x = x xor (x ushr 27)
                rngState = x
                val u = ((x * 2685821657736338717L) ushr 11).toDouble() * (1.0 / 9007199254740992.0)
                return u * 2.0 - 1.0
            }

            try {
                track.play()
                while (isGenerating.get()) {
                    val p = generatorParams.get()
                    val targetGain = p.volume
                    val phaseInc = 2.0 * PI * p.frequencyHz / sampleRate.toDouble()
                    val leftOn = p.channel == "stereo" || p.channel == "left"
                    val rightOn = p.channel == "stereo" || p.channel == "right"

                    for (i in 0 until framesPerChunk) {
                        smoothedGain += 0.005 * (targetGain - smoothedGain)
                        val rawSample: Double = when (p.type) {
                            "white" -> nextWhite() * 0.55
                            "sine" -> {
                                val s = sin(phase) * 0.75
                                phase += phaseInc
                                if (phase >= 2.0 * PI) phase -= 2.0 * PI
                                s
                            }
                            else -> {
                                val white = nextWhite()
                                b0 = 0.99886 * b0 + white * 0.0555179
                                b1 = 0.99332 * b1 + white * 0.0750759
                                b2 = 0.96900 * b2 + white * 0.1538520
                                b3 = 0.86650 * b3 + white * 0.3104856
                                b4 = 0.55000 * b4 + white * 0.5329522
                                b5 = -0.7616 * b5 - white * 0.0168980
                                val pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
                                b6 = white * 0.115926
                                pink.coerceIn(-0.95, 0.95)
                            }
                        }

                        val scaled = (rawSample * smoothedGain).toFloat().coerceIn(-0.98f, 0.98f)
                        stereoBuf[i * 2] = if (leftOn) scaled else 0f
                        stereoBuf[i * 2 + 1] = if (rightOn) scaled else 0f
                    }

                    val written = track.write(stereoBuf, 0, stereoBuf.size, AudioTrack.WRITE_BLOCKING)
                    if (written <= 0) break
                }
            } catch (_: Exception) {
            } finally {
                isGenerating.set(false)
                if (activeGeneratorTrack === track) {
                    activeGeneratorTrack = null
                }
                try {
                    track.pause()
                    track.flush()
                    track.stop()
                } catch (_: Exception) {}
                try {
                    track.release()
                } catch (_: Exception) {}
            }
        }, "DSPSignalGeneratorThread").also { it.start() }

        promise.resolve(true)
    }

    @ReactMethod
    fun updateSignalGenerator(config: ReadableMap, promise: Promise) {
        if (!isGenerating.get() || activeGeneratorTrack == null) {
            promise.reject("GEN_NOT_RUNNING", "Signal generator is not currently running.")
            return
        }
        val current = generatorParams.get()
        val type = config.getString("type") ?: current.type
        val freq = if (config.hasKey("frequencyHz")) config.getDouble("frequencyHz") else current.frequencyHz
        val vol = if (config.hasKey("volume")) config.getDouble("volume") else current.volume
        val ch = config.getString("channel") ?: current.channel

        generatorParams.set(
            GeneratorParams(
                type = type,
                frequencyHz = freq.coerceIn(20.0, 20000.0),
                volume = vol.coerceIn(0.0, 1.0),
                channel = ch
            )
        )
        promise.resolve(true)
    }

    @ReactMethod
    fun stopSignalGenerator(promise: Promise) {
        stopSignalGeneratorInternal()
        abandonAudioFocusIfIdle()
        promise.resolve(true)
    }

    @Synchronized
    private fun stopSignalGeneratorInternal() {
        isGenerating.set(false)
        // Pause/flush/stop AudioTrack BEFORE joining so WRITE_BLOCKING unblocks immediately
        activeGeneratorTrack?.let { trk ->
            try {
                trk.pause()
                trk.flush()
                trk.stop()
            } catch (_: Exception) {}
        }
        generatorThread?.let { thread ->
            if (thread !== Thread.currentThread()) {
                try {
                    thread.join(800)
                } catch (_: InterruptedException) {}
            }
        }
        generatorThread = null
    }

    // --- Persistent Continuous Full-Duplex Timing Session (Steps 3, 4, 5) ---

    private fun startTimingSessionInternal(): Pair<Int, Double> {
        synchronized(timingSessionLock) {
            if (timingSessionActive.get() && timingRecord != null && timingTrack != null) {
                return Pair(timingSampleRate, timingHardwareLatencyMs)
            }

            teardownTimingSessionLocked()
            requestAudioFocusIfNeeded()

            val preferredRate = resolveHardwareSampleRate()
            val (record, _) = createBestAudioRecordWithFallback(preferredRate, 4096)
                ?: throw IllegalStateException("Unable to open hardware AudioRecord for timing session.")

            val actualRate = record.sampleRate
            val targetInput = resolveActiveInputDevice()
            if (targetInput != null) {
                try {
                    record.setPreferredDevice(targetInput)
                } catch (_: Exception) {}
            }

            val framesPerBuf = audioManager
                .getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)
                ?.toIntOrNull()
                ?.coerceIn(64, 2048) ?: 256
            val quantumFrames = max(256, min(512, framesPerBuf * 2))

            val minTrackBytes = AudioTrack.getMinBufferSize(
                actualRate,
                AudioFormat.CHANNEL_OUT_STEREO,
                AudioFormat.ENCODING_PCM_FLOAT
            )
            // Keep AudioTrack FIFO tight for low, stable latency across Front/Rear/Sub passes
            val trackBufBytes = max(minTrackBytes, quantumFrames * 2 * 4 * 2)
            val track = try {
                buildLowLatencyStereoTrack(actualRate, trackBufBytes)
            } catch (e: Exception) {
                try { record.release() } catch (_: Exception) {}
                throw IllegalStateException("Unable to open low-latency AudioTrack for timing session: ${e.message}", e)
            }

            val estLatencyMs = ((framesPerBuf.toDouble() * 2.5 + quantumFrames.toDouble()) / actualRate.toDouble()) * 1000.0

            timingRecord = record
            timingTrack = track
            timingSampleRate = actualRate
            timingHardwareLatencyMs = estLatencyMs
            timingSessionActive.set(true)

            val readyLatch = CountDownLatch(2)
            val initError = AtomicReference<Exception?>(null)

            timingCaptureThread = Thread({
                Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
                val chunk = FloatArray(512)
                try {
                    record.startRecording()
                    if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                        throw IllegalStateException("Timing AudioRecord failed to enter recording state.")
                    }
                    readyLatch.countDown()

                    while (timingSessionActive.get()) {
                        val read = record.read(chunk, 0, chunk.size, AudioRecord.READ_BLOCKING)
                        if (read <= 0) {
                            if (timingSessionActive.get()) {
                                initError.set(IllegalStateException("Timing microphone stream stalled."))
                            }
                            break
                        }

                        val slot = activeTimingCaptureSlot.get()
                        if (slot != null && !slot.aborted.get()) {
                            var localClipped = 0
                            val curPos = slot.writePos.get()
                            val toCopy = max(0, min(read, slot.recorded.size - curPos))
                            for (i in 0 until toCopy) {
                                val s = chunk[i]
                                if (abs(s) >= 0.999f) localClipped++
                                slot.recorded[curPos + i] = s
                            }
                            if (localClipped > 0) {
                                slot.clippedCount.addAndGet(localClipped)
                            }
                            val nextPos = curPos + toCopy
                            slot.writePos.set(nextPos)

                            if (nextPos >= slot.preRollFrames && slot.preRollSignaled.compareAndSet(false, true)) {
                                slot.preRollLatch.countDown()
                            }
                            if (slot.preRollSignaled.get() &&
                                nextPos >= slot.targetTotalFrames.get() &&
                                slot.doneSignaled.compareAndSet(false, true)
                            ) {
                                slot.doneLatch.countDown()
                            }
                        }
                    }
                } catch (e: Exception) {
                    initError.set(e)
                    readyLatch.countDown()
                }
            }, "DSPTimingSessionCaptureThread").also { it.start() }

            timingPlayThread = Thread({
                Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
                val outBuf = FloatArray(quantumFrames * 2)
                try {
                    track.play()
                    readyLatch.countDown()

                    while (timingSessionActive.get()) {
                        val playSlot = activeTimingPlaySlot.get()
                        if (playSlot != null) {
                            val remaining = playSlot.interleaved.size - playSlot.offsetFloats
                            if (remaining <= 0) {
                                activeTimingPlaySlot.compareAndSet(playSlot, null)
                                outBuf.fill(0f)
                            } else {
                                val copyCount = min(outBuf.size, remaining)
                                System.arraycopy(playSlot.interleaved, playSlot.offsetFloats, outBuf, 0, copyCount)
                                if (copyCount < outBuf.size) {
                                    outBuf.fill(0f, copyCount, outBuf.size)
                                }
                                playSlot.offsetFloats += copyCount
                                if (playSlot.offsetFloats >= playSlot.interleaved.size) {
                                    activeTimingPlaySlot.compareAndSet(playSlot, null)
                                }
                            }
                        } else {
                            outBuf.fill(0f)
                        }

                        val written = track.write(outBuf, 0, outBuf.size, AudioTrack.WRITE_BLOCKING)
                        if (written <= 0) break
                    }
                } catch (e: Exception) {
                    initError.set(e)
                    readyLatch.countDown()
                }
            }, "DSPTimingSessionPlayThread").also { it.start() }

            val startedOk = readyLatch.await(2000, TimeUnit.MILLISECONDS)
            val err = initError.get()
            if (!startedOk || err != null) {
                teardownTimingSessionLocked()
                throw err ?: IllegalStateException("Timed out starting continuous timing audio session.")
            }

            return Pair(actualRate, estLatencyMs)
        }
    }

    private fun teardownTimingSessionLocked() {
        timingSessionActive.set(false)
        activeTimingPlaySlot.set(null)
        activeTimingCaptureSlot.getAndSet(null)?.let { slot ->
            slot.aborted.set(true)
            slot.preRollLatch.countDown()
            slot.doneLatch.countDown()
        }

        timingTrack?.let { trk ->
            try {
                trk.pause()
                trk.flush()
                trk.stop()
            } catch (_: Exception) {}
        }
        timingRecord?.let { rec ->
            try {
                if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    rec.stop()
                }
            } catch (_: Exception) {}
        }

        timingCaptureThread?.let { t ->
            if (t !== Thread.currentThread()) {
                try { t.join(800) } catch (_: InterruptedException) {}
            }
        }
        timingPlayThread?.let { t ->
            if (t !== Thread.currentThread()) {
                try { t.join(800) } catch (_: InterruptedException) {}
            }
        }
        timingCaptureThread = null
        timingPlayThread = null

        timingTrack?.let { trk ->
            try { trk.release() } catch (_: Exception) {}
        }
        timingRecord?.let { rec ->
            try { rec.release() } catch (_: Exception) {}
        }
        timingTrack = null
        timingRecord = null
    }

    private fun stopTimingSessionInternal() {
        synchronized(timingSessionLock) {
            teardownTimingSessionLocked()
        }
    }

    @ReactMethod
    fun startTimingSession(promise: Promise) {
        if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            promise.reject("PERMISSION_DENIED", "Microphone permission is required for acoustic timing session.")
            return
        }
        if (isMeasuring.get()) {
            promise.reject("MEASUREMENT_IN_PROGRESS", "Another measurement is currently active.")
            return
        }

        stopLiveCaptureInternal()
        stopSignalGeneratorInternal()

        try {
            val (sr, latMs) = startTimingSessionInternal()
            val res = Arguments.createMap().apply {
                putInt("sampleRate", sr)
                putDouble("hardwareLatencyMs", latMs)
            }
            promise.resolve(res)
        } catch (e: Exception) {
            promise.reject("TIMING_SESSION_ERROR", e.message ?: "Unable to start timing session.", e)
        }
    }

    @ReactMethod
    fun runTimingMeasurementInSession(params: ReadableMap, promise: Promise) {
        if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            promise.reject("PERMISSION_DENIED", "Microphone permission is required for acoustic measurement.")
            return
        }
        if (!isMeasuring.compareAndSet(false, true)) {
            promise.reject("MEASUREMENT_IN_PROGRESS", "Another measurement is already active.")
            return
        }

        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            try {
                val (actualSampleRate, sessionLatencyMs) = startTimingSessionInternal()

                val leftB64 = params.getString("stimulusLeftBase64")
                    ?: throw IllegalArgumentException("Missing stimulusLeftBase64")
                val rightB64 = params.getString("stimulusRightBase64") ?: leftB64
                val requestedRate = if (params.hasKey("sampleRate") && params.getInt("sampleRate") > 0) {
                    params.getInt("sampleRate")
                } else {
                    actualSampleRate
                }
                val preRollMs = if (params.hasKey("preRollMs")) params.getInt("preRollMs") else 240
                val postRollMs = if (params.hasKey("postRollMs")) params.getInt("postRollMs") else 360

                val rawLeftSamples = decodeBase64Float32(leftB64)
                val rawRightSamples = decodeBase64Float32(rightB64)
                val rawStimFrames = min(rawLeftSamples.size, rawRightSamples.size)
                if (rawStimFrames <= 0) {
                    throw IllegalArgumentException("Stimulus buffer is empty.")
                }

                val leftSamples = resampleFloatArray(rawLeftSamples, rawStimFrames, requestedRate, actualSampleRate)
                val rightSamples = resampleFloatArray(rawRightSamples, rawStimFrames, requestedRate, actualSampleRate)
                val stimFrames = min(leftSamples.size, rightSamples.size)

                val preRollFrames = max(512, (actualSampleRate * preRollMs) / 1000)
                val postRollFrames = max(512, (actualSampleRate * postRollMs) / 1000)
                val maxCap = preRollFrames + stimFrames + postRollFrames + actualSampleRate

                val interleaved = FloatArray(stimFrames * 2)
                for (i in 0 until stimFrames) {
                    interleaved[i * 2] = leftSamples[i]
                    interleaved[i * 2 + 1] = rightSamples[i]
                }

                val captureSlot = TimingCaptureSlot(
                    capacity = maxCap,
                    preRollFrames = preRollFrames,
                    initialTargetFrames = preRollFrames + stimFrames + postRollFrames
                )
                activeTimingCaptureSlot.set(captureSlot)

                try {
                    val preWaitMs = ((preRollFrames.toDouble() / actualSampleRate.toDouble()) * 1000.0).toLong() + 2000L
                    if (!captureSlot.preRollLatch.await(preWaitMs, TimeUnit.MILLISECONDS) || captureSlot.aborted.get()) {
                        throw IllegalStateException("Timed out waiting for timing session pre-roll frames.")
                    }

                    val actualPreRollFrames = captureSlot.writePos.get()
                    val finalTargetFrames = min(maxCap, actualPreRollFrames + stimFrames + postRollFrames)
                    captureSlot.targetTotalFrames.set(finalTargetFrames)

                    // Hand stimulus directly to the already-running continuous AudioTrack thread
                    activeTimingPlaySlot.set(TimingPlaySlot(interleaved))

                    val playWaitMs = (((stimFrames + postRollFrames).toDouble() / actualSampleRate.toDouble()) * 1000.0).toLong() + 3500L
                    captureSlot.doneLatch.await(playWaitMs, TimeUnit.MILLISECONDS)

                    if (captureSlot.aborted.get()) {
                        throw IllegalStateException("Timing session was interrupted before completion.")
                    }

                    val totalCaptured = min(finalTargetFrames, captureSlot.writePos.get())
                    val finalBuffer = captureSlot.recorded.copyOf(totalCaptured)
                    val encodedRecording = encodeFloat32Base64(finalBuffer)

                    val result = Arguments.createMap().apply {
                        putString("recordedBase64", encodedRecording)
                        putInt("sampleRate", actualSampleRate)
                        putInt("preRollSamples", actualPreRollFrames)
                        putDouble("hardwareLatencyMs", sessionLatencyMs)
                        putInt("clippedSamples", captureSlot.clippedCount.get())
                    }
                    promise.resolve(result)
                } finally {
                    activeTimingCaptureSlot.compareAndSet(captureSlot, null)
                }
            } catch (e: Exception) {
                promise.reject("MEASUREMENT_FAILED", e.message ?: "Timing session measurement failed", e)
            } finally {
                isMeasuring.set(false)
            }
        }, "DSPTimingMeasurementRunner").start()
    }

    @ReactMethod
    fun stopTimingSession(promise: Promise) {
        stopTimingSessionInternal()
        abandonAudioFocusIfIdle()
        promise.resolve(true)
    }

    // --- Standalone Synchronized Full-Duplex Acoustic Measurement (Sweeps) ---

    @ReactMethod
    fun runSynchronizedMeasurement(params: ReadableMap, promise: Promise) {
        if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            promise.reject("PERMISSION_DENIED", "Microphone permission is required for acoustic measurement.")
            return
        }
        if (!isMeasuring.compareAndSet(false, true)) {
            promise.reject("MEASUREMENT_IN_PROGRESS", "Another measurement is already active.")
            return
        }

        stopTimingSessionInternal()
        stopLiveCaptureInternal()
        stopSignalGeneratorInternal()
        requestAudioFocusIfNeeded()

        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            try {
                val leftB64 = params.getString("stimulusLeftBase64")
                    ?: throw IllegalArgumentException("Missing stimulusLeftBase64")
                val rightB64 = params.getString("stimulusRightBase64") ?: leftB64
                val requestedRate = if (params.hasKey("sampleRate") && params.getInt("sampleRate") > 0) {
                    params.getInt("sampleRate")
                } else {
                    resolveHardwareSampleRate()
                }
                val preRollMs = if (params.hasKey("preRollMs")) params.getInt("preRollMs") else 250
                val postRollMs = if (params.hasKey("postRollMs")) params.getInt("postRollMs") else 450

                val rawLeftSamples = decodeBase64Float32(leftB64)
                val rawRightSamples = decodeBase64Float32(rightB64)
                val rawStimFrames = min(rawLeftSamples.size, rawRightSamples.size)
                if (rawStimFrames <= 0) {
                    throw IllegalArgumentException("Stimulus buffer is empty.")
                }

                val (record, _) = createBestAudioRecordWithFallback(requestedRate, 4096)
                    ?: throw IllegalStateException("Unable to open hardware AudioRecord.")

                val actualSampleRate = record.sampleRate
                val targetInput = resolveActiveInputDevice()
                if (targetInput != null) {
                    try {
                        record.setPreferredDevice(targetInput)
                    } catch (_: Exception) {}
                }

                // Resample stimulus with 4-point Catmull-Rom cubic interpolation if hardware rate differs from requestedRate
                val leftSamples = resampleFloatArray(rawLeftSamples, rawStimFrames, requestedRate, actualSampleRate)
                val rightSamples = resampleFloatArray(rawRightSamples, rawStimFrames, requestedRate, actualSampleRate)
                val stimFrames = min(leftSamples.size, rightSamples.size)

                val preRollFrames = max(512, (actualSampleRate * preRollMs) / 1000)
                val postRollFrames = max(512, (actualSampleRate * postRollMs) / 1000)
                val totalRecordFrames = preRollFrames + stimFrames + postRollFrames

                // Append brief silence tail (~100 ms) so the AudioTrack hardware FIFO drains the full stimulus tail cleanly
                val drainTailFrames = max(512, (actualSampleRate * 100) / 1000)
                val interleaved = FloatArray((stimFrames + drainTailFrames) * 2)
                for (i in 0 until stimFrames) {
                    interleaved[i * 2] = leftSamples[i]
                    interleaved[i * 2 + 1] = rightSamples[i]
                }

                val framesPerBufferStr = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)
                val framesPerBuf = framesPerBufferStr?.toIntOrNull()?.coerceIn(64, 2048) ?: 256
                val minTrackBytes = AudioTrack.getMinBufferSize(
                    actualSampleRate,
                    AudioFormat.CHANNEL_OUT_STEREO,
                    AudioFormat.ENCODING_PCM_FLOAT
                )
                // Conservative low-latency buffer size (never 64 KB) so stimulus playback starts tightly and drains quickly
                val targetTrackBytes = max(minTrackBytes, min(framesPerBuf * 2 * 4 * 4, 2048 * 2 * 4))
                val track = buildLowLatencyStereoTrack(actualSampleRate, targetTrackBytes)

                val recorded = FloatArray(totalRecordFrames)
                var recordedFrames = 0
                var clippedCount = 0
                var playbackDrainedCleanly = false

                try {
                    val startPlayLatch = CountDownLatch(1)
                    val playReadyLatch = CountDownLatch(1)
                    val playError = AtomicReference<Exception?>(null)

                    // Pre-launch playback thread waiting on startPlayLatch so trigger coincides tightly with actualPreRollFrames
                    val playThread = Thread({
                        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
                        try {
                            track.play()
                            playReadyLatch.countDown()
                            if (!startPlayLatch.await(5000, TimeUnit.MILLISECONDS)) {
                                return@Thread
                            }
                            var writtenFloats = 0
                            val writeStep = 1024 // 512 stereo frames per write
                            while (writtenFloats < interleaved.size) {
                                val count = min(writeStep, interleaved.size - writtenFloats)
                                val w = track.write(interleaved, writtenFloats, count, AudioTrack.WRITE_BLOCKING)
                                if (w <= 0) break
                                writtenFloats += w
                            }
                        } catch (e: Exception) {
                            playError.set(e)
                            playReadyLatch.countDown()
                        }
                    }, "DSPStimulusPlayThread")
                    playThread.start()
                    playReadyLatch.await(1000, TimeUnit.MILLISECONDS)

                    record.startRecording()
                    if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                        startPlayLatch.countDown()
                        throw IllegalStateException("AudioRecord failed to enter recording state.")
                    }

                    // 1. Capture pre-roll ambient noise floor before triggering stimulus playback
                    val chunk = FloatArray(512)
                    while (recordedFrames < preRollFrames) {
                        val toRead = min(chunk.size, preRollFrames - recordedFrames)
                        val read = record.read(chunk, 0, toRead, AudioRecord.READ_BLOCKING)
                        if (read <= 0) break
                        for (i in 0 until read) {
                            val s = chunk[i]
                            if (abs(s) >= 0.999f) clippedCount++
                            recorded[recordedFrames + i] = s
                        }
                        recordedFrames += read
                    }

                    val actualPreRollFrames = recordedFrames

                    // 2. Release pre-armed playback thread immediately at exact end of pre-roll
                    startPlayLatch.countDown()

                    // 3. Continue capturing continuously until totalRecordFrames completed
                    while (recordedFrames < totalRecordFrames) {
                        val toRead = min(chunk.size, totalRecordFrames - recordedFrames)
                        val read = record.read(chunk, 0, toRead, AudioRecord.READ_BLOCKING)
                        if (read <= 0) break
                        for (i in 0 until read) {
                            val s = chunk[i]
                            if (abs(s) >= 0.999f) clippedCount++
                            recorded[recordedFrames + i] = s
                        }
                        recordedFrames += read
                    }

                    playThread.join(4000)
                    playError.get()?.let { throw it }
                    playbackDrainedCleanly = true

                    val ts = AudioTimestamp()
                    val estLatencyMs = if (track.getTimestamp(ts) && ts.framePosition > 0) {
                        (framesPerBuf.toDouble() * 2.0 / actualSampleRate.toDouble()) * 1000.0
                    } else {
                        (framesPerBuf.toDouble() * 2.5 / actualSampleRate.toDouble()) * 1000.0
                    }

                    val finalBuffer = if (recordedFrames == recorded.size) {
                        recorded
                    } else {
                        recorded.copyOf(recordedFrames)
                    }

                    val encodedRecording = encodeFloat32Base64(finalBuffer)

                    val result = Arguments.createMap().apply {
                        putString("recordedBase64", encodedRecording)
                        putInt("sampleRate", actualSampleRate)
                        putInt("preRollSamples", actualPreRollFrames)
                        putDouble("hardwareLatencyMs", estLatencyMs)
                        putInt("clippedSamples", clippedCount)
                    }
                    promise.resolve(result)
                } finally {
                    try {
                        if (playbackDrainedCleanly) {
                            // Allow queued silence tail to finish cleanly without hard flush-clipping
                            track.stop()
                        } else {
                            track.pause()
                            track.flush()
                            track.stop()
                        }
                    } catch (_: Exception) {}
                    track.release()
                    try {
                        if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                            record.stop()
                        }
                    } catch (_: Exception) {}
                    record.release()
                }
            } catch (e: Exception) {
                promise.reject("MEASUREMENT_FAILED", e.message ?: "Acoustic measurement failed", e)
            } finally {
                isMeasuring.set(false)
                abandonAudioFocusIfIdle()
            }
        }, "DSPSyncMeasurementThread").start()
    }

    @ReactMethod
    fun pickCalibrationFile(promise: Promise) {
        val activity = currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "No foreground activity available to open document picker.")
            return
        }
        pendingFilePickerPromise?.let { prev ->
            prev.resolve(Arguments.createMap().apply { putBoolean("cancelled", true) })
        }
        pendingFilePickerPromise = promise
        try {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
            }
            activity.startActivityForResult(intent, REQ_PICK_CAL_FILE)
        } catch (e: Exception) {
            pendingFilePickerPromise = null
            promise.reject("PICKER_LAUNCH_ERROR", e.message ?: "Unable to launch file picker", e)
        }
    }

    @ReactMethod
    fun exportPdfFile(params: ReadableMap, promise: Promise) {
        try {
            val rawName = params.getString("fileName") ?: "DSPCorrectionPro_Report.pdf"
            val baseWithoutExt = if (rawName.endsWith(".pdf", ignoreCase = true)) {
                rawName.substring(0, rawName.length - 4)
            } else {
                rawName
            }
            val safeBase = baseWithoutExt.replace(Regex("[^A-Za-z0-9_-]"), "_").ifBlank {
                "DSPCorrectionPro_Report"
            }
            val sanitizedName = "$safeBase.pdf"

            val pdfBase64 = params.getString("pdfBase64")
                ?: throw IllegalArgumentException("Missing pdfBase64 payload")
            val mode = params.getString("mode") ?: "save"

            val pdfBytes = Base64.decode(pdfBase64, Base64.DEFAULT)

            // 1. Always save inside app reports directory for reliable FileProvider sharing
            val reportsDir = File(reactContext.filesDir, "reports")
            if (!reportsDir.exists()) {
                reportsDir.mkdirs()
            }
            val internalFile = File(reportsDir, sanitizedName)
            FileOutputStream(internalFile).use { it.write(pdfBytes) }

            var savedLocation = internalFile.absolutePath

            // 2. Write user-visible copy:
            // - Android 10+ (API 29+): Public Downloads/DSPCorrectionPro via MediaStore
            // - Android 7-9 (API 24-28): App-accessible external Downloads folder (no runtime storage permission needed)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    val values = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, sanitizedName)
                        put(MediaStore.MediaColumns.MIME_TYPE, "application/pdf")
                        put(
                            MediaStore.MediaColumns.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + "/DSPCorrectionPro"
                        )
                    }
                    val resolver = reactContext.contentResolver
                    val downloadUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    if (downloadUri != null) {
                        resolver.openOutputStream(downloadUri)?.use { out ->
                            out.write(pdfBytes)
                        }
                        savedLocation = "Downloads/DSPCorrectionPro/$sanitizedName"
                    }
                } catch (_: Exception) {
                }
            } else {
                try {
                    val extDownloads = reactContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    if (extDownloads != null) {
                        val subDir = File(extDownloads, "DSPCorrectionPro")
                        if (!subDir.exists()) subDir.mkdirs()
                        val extFile = File(subDir, sanitizedName)
                        FileOutputStream(extFile).use { it.write(pdfBytes) }
                        savedLocation = extFile.absolutePath
                    }
                } catch (_: Exception) {
                }
            }

            var shared = false
            if (mode == "share") {
                val authority = "${reactContext.packageName}.fileprovider"
                val contentUri = FileProvider.getUriForFile(reactContext, authority, internalFile)
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "application/pdf"
                    putExtra(Intent.EXTRA_STREAM, contentUri)
                    putExtra(Intent.EXTRA_SUBJECT, sanitizedName)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(shareIntent, "Share DSP Tuning Report").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val activity = currentActivity
                if (activity != null) {
                    activity.startActivity(chooser)
                } else {
                    reactContext.startActivity(chooser)
                }
                shared = true
            }

            val res = Arguments.createMap().apply {
                putString("savedPath", savedLocation)
                putBoolean("shared", shared)
            }
            promise.resolve(res)
        } catch (e: Exception) {
            promise.reject("PDF_EXPORT_ERROR", e.message ?: "Failed to save or share PDF", e)
        }
    }

    // --- Helpers ---

    private fun buildMediaAudioAttributes(): AudioAttributes =
        AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()

    private fun buildLowLatencyStereoTrack(sampleRate: Int, bufferBytes: Int): AudioTrack {
        val builder = AudioTrack.Builder()
            .setAudioAttributes(buildMediaAudioAttributes())
            .setAudioFormat(
                AudioFormat.Builder()
                    .setSampleRate(sampleRate)
                    .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                    .build()
            )
            .setBufferSizeInBytes(bufferBytes)
            .setTransferMode(AudioTrack.MODE_STREAM)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
        }
        return builder.build()
    }

    private fun requestAudioFocusIfNeeded() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    audioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                        .setAudioAttributes(buildMediaAudioAttributes())
                        .setOnAudioFocusChangeListener(focusChangeListener, mainHandler)
                        .build()
                }
                audioFocusRequest?.let { audioManager.requestAudioFocus(it) }
            } else {
                @Suppress("DEPRECATION")
                audioManager.requestAudioFocus(
                    focusChangeListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
                )
            }
        } catch (_: Exception) {}
    }

    private fun abandonAudioFocusIfIdle() {
        if (isCapturing.get() || isGenerating.get() || timingSessionActive.get() || isMeasuring.get()) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
            } else {
                @Suppress("DEPRECATION")
                audioManager.abandonAudioFocus(focusChangeListener)
            }
        } catch (_: Exception) {}
    }

    private fun resampleFloatArray(
        src: FloatArray,
        srcLen: Int,
        srcRate: Int,
        dstRate: Int
    ): FloatArray {
        if (srcLen <= 0) return FloatArray(0)
        if (srcRate <= 0 || dstRate <= 0 || srcRate == dstRate) {
            return if (src.size == srcLen) src else src.copyOf(srcLen)
        }
        val ratio = srcRate.toDouble() / dstRate.toDouble()
        val dstLen = max(1, (srcLen.toDouble() / ratio).roundToInt())
        val out = FloatArray(dstLen)

        fun sampleAt(idx: Int): Float {
            val c = idx.coerceIn(0, srcLen - 1)
            return src[c]
        }

        for (i in 0 until dstLen) {
            val pos = i * ratio
            val i1 = floor(pos).toInt()
            val t = pos - i1

            val y0 = sampleAt(i1 - 1)
            val y1 = sampleAt(i1)
            val y2 = sampleAt(i1 + 1)
            val y3 = sampleAt(i1 + 2)

            val a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3
            val a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3
            val a2 = -0.5 * y0 + 0.5 * y2
            val a3 = y1.toDouble()

            val v = ((a0 * t + a1) * t + a2) * t + a3
            out[i] = v.toFloat().coerceIn(-1.0f, 1.0f)
        }
        return out
    }

    private fun resolveHardwareSampleRate(): Int {
        val nativeProp = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull()
        // Prefer the device's native output mixer sample rate first to prevent OS SRC pitch/rate mismatch
        val candidates = listOfNotNull(nativeProp, 48000, 44100).distinct()
        for (rate in candidates) {
            val minBuf = AudioRecord.getMinBufferSize(
                rate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_FLOAT
            )
            if (minBuf > 0) return rate
        }
        return 48000
    }

    private fun isUnprocessedAudioSupported(): Boolean {
        val prop = audioManager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED)
        return prop.equals("true", ignoreCase = true)
    }

    private fun createBestAudioRecordWithFallback(
        preferredRate: Int,
        minFrames: Int
    ): Pair<AudioRecord, Boolean>? {
        val nativeProp = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull()
        val ratesToTry = listOfNotNull(preferredRate, nativeProp, 48000, 44100).distinct()
        for (rate in ratesToTry) {
            createBestAudioRecord(rate, minFrames)?.let { return it }
        }
        return null
    }

    private fun createBestAudioRecord(sampleRate: Int, minFrames: Int): Pair<AudioRecord, Boolean>? {
        val minBytes = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_FLOAT
        )
        if (minBytes <= 0) return null
        val bufferBytes = max(minBytes * 2, minFrames * 4)

        val sourcesToTry = if (isUnprocessedAudioSupported()) {
            listOf(
                MediaRecorder.AudioSource.UNPROCESSED to true,
                MediaRecorder.AudioSource.VOICE_RECOGNITION to false,
                MediaRecorder.AudioSource.MIC to false
            )
        } else {
            listOf(
                MediaRecorder.AudioSource.VOICE_RECOGNITION to false,
                MediaRecorder.AudioSource.MIC to false
            )
        }

        for ((source, isUnproc) in sourcesToTry) {
            try {
                val rec = AudioRecord.Builder()
                    .setAudioSource(source)
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(bufferBytes)
                    .build()

                if (rec.state == AudioRecord.STATE_INITIALIZED) {
                    return Pair(rec, isUnproc)
                } else {
                    rec.release()
                }
            } catch (_: Exception) {
            }
        }
        return null
    }

    private fun listFilteredInputDevices(): List<AudioDeviceInfo> {
        return audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)
            .filter {
                it.isSource &&
                    it.type != AudioDeviceInfo.TYPE_TELEPHONY &&
                    it.type != AudioDeviceInfo.TYPE_FM_TUNER
            }
    }

    /**
     * Unified active input resolver used identically by buildRouteInfoMap(), startLiveCapture(),
     * startTimingSession(), and runSynchronizedMeasurement() so hardware AudioRecord ALWAYS binds
     * to the exact mic displayed in UI.
     */
    private fun resolveActiveInputDevice(): AudioDeviceInfo? {
        val rawInputs = listFilteredInputDevices()
        val prefId = preferredInputDeviceId
        if (prefId != null) {
            rawInputs.firstOrNull { it.id == prefId }?.let { return it }
        }
        // Prefer external USB or Wired measurement mic automatically when connected
        rawInputs.firstOrNull {
            val cat = classifyInputCategory(it.type)
            cat == "usb" || cat == "wired"
        }?.let { return it }

        return rawInputs.firstOrNull()
    }

    /**
     * Resolves the real active media output device without falsely blaming Bluetooth when a
     * wired AUX cable or USB DAC is connected alongside a paired Bluetooth watch/head unit.
     */
    private fun resolveActiveOutputDevice(): AudioDeviceInfo? {
        // Android 13+ (API 33+): ask AudioManager for the actual routed media playback device
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                val routed = audioManager
                    .getAudioDevicesForAttributes(buildMediaAudioAttributes())
                    .filter { it.isSink }
                if (routed.isNotEmpty()) {
                    return routed.first()
                }
            } catch (_: Exception) {}
        }

        val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { it.isSink }
        // Prioritize wired/USB output over Bluetooth so paired BT peripherals don't cause false warnings
        return outputs.firstOrNull { classifyOutputCategory(it.type) == "usb" }
            ?: outputs.firstOrNull { classifyOutputCategory(it.type) == "wired" }
            ?: outputs.firstOrNull { classifyOutputCategory(it.type) == "bluetooth" }
            ?: outputs.firstOrNull { classifyOutputCategory(it.type) == "speaker" }
            ?: outputs.firstOrNull()
    }

    private fun classifyInputCategory(type: Int): String = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_MIC -> "internal"
        AudioDeviceInfo.TYPE_USB_DEVICE,
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_USB_ACCESSORY -> "usb"
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_LINE_ANALOG,
        AudioDeviceInfo.TYPE_LINE_DIGITAL,
        AudioDeviceInfo.TYPE_AUX_LINE -> "wired"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        26, // TYPE_BLE_HEADSET
        27  // TYPE_BLE_SPEAKER
        -> "bluetooth"
        else -> "external"
    }

    private fun classifyOutputCategory(type: Int): String = when (type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        26, // TYPE_BLE_HEADSET
        27, // TYPE_BLE_SPEAKER
        30  // TYPE_BLE_BROADCAST
        -> "bluetooth"
        AudioDeviceInfo.TYPE_USB_DEVICE,
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_USB_ACCESSORY -> "usb"
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_LINE_ANALOG,
        AudioDeviceInfo.TYPE_LINE_DIGITAL,
        AudioDeviceInfo.TYPE_AUX_LINE -> "wired"
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "speaker"
        else -> "other"
    }

    private fun friendlyInputName(info: AudioDeviceInfo): String {
        val prod = info.productName?.toString()?.trim().orEmpty()
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> {
                val addr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.address else ""
                if (addr.contains("back", ignoreCase = true)) "Internal Back Microphone"
                else if (addr.contains("bottom", ignoreCase = true)) "Internal Bottom Microphone"
                else "Internal Microphone"
            }
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_USB_HEADSET -> if (prod.isNotEmpty()) "USB Mic ($prod)" else "USB Microphone"
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_LINE_ANALOG -> if (prod.isNotEmpty()) "Wired Mic ($prod)" else "Wired External Mic"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO, 26 -> if (prod.isNotEmpty()) "Bluetooth Mic ($prod)" else "Bluetooth Microphone"
            else -> if (prod.isNotEmpty()) prod else "External Audio Input"
        }
    }

    private fun friendlyOutputName(info: AudioDeviceInfo): String {
        val prod = info.productName?.toString()?.trim().orEmpty()
        return when (classifyOutputCategory(info.type)) {
            "bluetooth" -> if (prod.isNotEmpty()) "Bluetooth ($prod)" else "Bluetooth Audio"
            "usb" -> if (prod.isNotEmpty()) "USB Audio ($prod)" else "USB DAC / Head Unit"
            "wired" -> "Wired AUX / Line Out"
            "speaker" -> "Device Speaker"
            else -> if (prod.isNotEmpty()) prod else "Audio Output"
        }
    }

    private fun buildRouteInfoMap(): WritableMap {
        val rawInputs = listFilteredInputDevices()
        val inputsArray = Arguments.createArray()

        rawInputs.forEachIndexed { idx, dev ->
            val cat = classifyInputCategory(dev.type)
            val map = Arguments.createMap().apply {
                putString("id", dev.id.toString())
                putString("name", friendlyInputName(dev))
                putString("category", cat)
                putBoolean("isDefault", idx == 0)
            }
            inputsArray.pushMap(map)
        }

        if (rawInputs.isEmpty()) {
            val fallback = Arguments.createMap().apply {
                putString("id", "default")
                putString("name", "Internal Microphone")
                putString("category", "internal")
                putBoolean("isDefault", true)
            }
            inputsArray.pushMap(fallback)
        }

        val activeInput = resolveActiveInputDevice()
        val selectedId = activeInput?.id?.toString() ?: "default"
        val selectedName = activeInput?.let { friendlyInputName(it) } ?: "Internal Microphone"
        val selectedCat = activeInput?.let { classifyInputCategory(it.type) } ?: "internal"

        val activeOutput = resolveActiveOutputDevice()
        val outCat = activeOutput?.let { classifyOutputCategory(it.type) } ?: "speaker"
        val outName = activeOutput?.let { friendlyOutputName(it) } ?: "Device Speaker"
        val sr = timingRecord?.sampleRate ?: activeAudioRecord?.sampleRate ?: resolveHardwareSampleRate()
        val framesPerBuf = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)?.toIntOrNull() ?: 256
        val estBufMs = (framesPerBuf.toDouble() / sr.toDouble()) * 1000.0

        return Arguments.createMap().apply {
            putArray("inputs", inputsArray)
            putString("selectedInputId", selectedId)
            putString("selectedInputName", selectedName)
            putString("outputName", outName)
            putString("outputCategory", outCat)
            putBoolean("isBluetoothOutput", outCat == "bluetooth")
            putBoolean("isBluetoothInput", selectedCat == "bluetooth")
            putInt("sampleRate", sr)
            putBoolean("isUnprocessedSupported", isUnprocessedAudioSupported())
            putDouble("hardwareInputLatencyMs", estBufMs)
            putDouble("hardwareOutputLatencyMs", estBufMs * 1.5)
        }
    }

    private fun decodeBase64Float32(b64: String): FloatArray {
        val bytes = Base64.decode(b64, Base64.DEFAULT)
        val floatCount = bytes.size / 4
        val out = FloatArray(floatCount)
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(out)
        return out
    }

    private fun encodeFloat32Base64(samples: FloatArray): String {
        val bb = ByteBuffer.allocate(samples.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        bb.asFloatBuffer().put(samples)
        return Base64.encodeToString(bb.array(), Base64.NO_WRAP)
    }

    private fun queryDisplayName(uri: Uri): String? {
        var cursor: Cursor? = null
        return try {
            cursor = reactContext.contentResolver.query(uri, null, null, null, null)
            if (cursor != null && cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) cursor.getString(idx) else null
            } else null
        } catch (_: Exception) {
            null
        } finally {
            cursor?.close()
        }
    }

    private fun emitRouteChange() {
        try {
            emitEvent("onAudioRouteChanged", buildRouteInfoMap())
        } catch (_: Exception) {}
    }

    private fun emitError(message: String) {
        val map = Arguments.createMap().apply {
            putString("message", message)
        }
        emitEvent("onAudioError", map)
    }

    private fun emitEvent(eventName: String, params: WritableMap) {
        if (reactContext.hasActiveReactInstance()) {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, params)
        }
    }

    override fun onHostResume() {
        emitRouteChange()
    }

    override fun onHostPause() {
        val wasActive = isCapturing.get() || isGenerating.get() || timingSessionActive.get()
        stopTimingSessionInternal()
        stopLiveCaptureInternal()
        stopSignalGeneratorInternal()
        abandonAudioFocusIfIdle()
        if (wasActive) {
            emitError("Audio stream paused while app moved to background.")
        }
    }

    override fun onHostDestroy() {
        stopTimingSessionInternal()
        stopLiveCaptureInternal()
        stopSignalGeneratorInternal()
        abandonAudioFocusIfIdle()
        pendingPermissionPromise?.resolve(false)
        pendingPermissionPromise = null
        pendingFilePickerPromise?.resolve(Arguments.createMap().apply { putBoolean("cancelled", true) })
        pendingFilePickerPromise = null
        try {
            audioManager.unregisterAudioDeviceCallback(deviceCallback)
        } catch (_: Exception) {}
        try {
            reactContext.removeActivityEventListener(activityEventListener)
            reactContext.removeLifecycleEventListener(this)
        } catch (_: Exception) {}
    }
}
