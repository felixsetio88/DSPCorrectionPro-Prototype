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
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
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
    private var captureThread: Thread? = null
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
    private var generatorThread: Thread? = null

    // Synchronized measurement lock
    private val isMeasuring = AtomicBoolean(false)

    // Pending permission & file picker promises
    private var pendingPermissionPromise: Promise? = null
    private var pendingFilePickerPromise: Promise? = null

    private val deviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
            emitRouteChange()
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
            val currentPref = preferredInputDeviceId
            if (currentPref != null && removedDevices != null) {
                if (removedDevices.any { it.id == currentPref }) {
                    preferredInputDeviceId = null
                }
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
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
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

            val rec = activeAudioRecord
            if (rec != null) {
                val targetDevice = resolvePreferredInputDevice()
                rec.setPreferredDevice(targetDevice)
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

        stopLiveCaptureInternal()

        val sampleRate = resolveHardwareSampleRate()
        val safeHop = max(512, min(8192, hopSize))
        val (record, usedUnprocessed) = createBestAudioRecord(sampleRate, safeHop * 4)
            ?: run {
                promise.reject(
                    "AUDIO_RECORD_INIT_FAILED",
                    "Could not initialize Android AudioRecord hardware stream."
                )
                return
            }

        val targetInput = resolvePreferredInputDevice()
        if (targetInput != null) {
            record.setPreferredDevice(targetInput)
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
                            break
                        }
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
                emitError("Audio capture interrupted: ${e.message}")
            } finally {
                try {
                    if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                        record.stop()
                    }
                } catch (_: Exception) {}
                record.release()
                if (activeAudioRecord === record) {
                    activeAudioRecord = null
                }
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
        promise.resolve(true)
    }

    private fun stopLiveCaptureInternal() {
        isCapturing.set(false)
        captureThread?.let { thread ->
            try {
                thread.join(500)
            } catch (_: InterruptedException) {}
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

        if (isGenerating.get()) {
            promise.resolve(true)
            return
        }

        val sampleRate = resolveHardwareSampleRate()
        val framesPerChunk = 1024
        val minBytes = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_STEREO,
            AudioFormat.ENCODING_PCM_FLOAT
        )
        val bufferBytes = max(minBytes, framesPerChunk * 2 * 4 * 2)

        val trackBuilder = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            )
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
            trackBuilder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
        }

        val track = try {
            trackBuilder.build()
        } catch (e: Exception) {
            promise.reject("AUDIO_TRACK_INIT_FAILED", e.message ?: "Failed to create AudioTrack", e)
            return
        }

        isGenerating.set(true)
        generatorThread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val stereoBuf = FloatArray(framesPerChunk * 2)

            // Paul Kellet refined 7-state pink noise filter states
            var b0 = 0.0
            var b1 = 0.0
            var b2 = 0.0
            var b3 = 0.0
            var b4 = 0.0
            var b5 = 0.0
            var b6 = 0.0

            // Xorshift64* PRNG state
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
                                // Paul Kellet pink noise (-3 dB/octave, +/-0.05 dB accuracy)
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

                    track.write(stereoBuf, 0, stereoBuf.size, AudioTrack.WRITE_BLOCKING)
                }
            } catch (_: Exception) {
            } finally {
                try {
                    track.pause()
                    track.flush()
                    track.stop()
                } catch (_: Exception) {}
                track.release()
            }
        }, "DSPSignalGeneratorThread").also { it.start() }

        promise.resolve(true)
    }

    @ReactMethod
    fun updateSignalGenerator(config: ReadableMap, promise: Promise) {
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
        promise.resolve(true)
    }

    private fun stopSignalGeneratorInternal() {
        isGenerating.set(false)
        generatorThread?.let { thread ->
            try {
                thread.join(500)
            } catch (_: InterruptedException) {}
        }
        generatorThread = null
    }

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

        // Pause background live capture and generator during deterministic full-duplex measurement
        stopLiveCaptureInternal()
        stopSignalGeneratorInternal()

        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            try {
                val leftB64 = params.getString("stimulusLeftBase64")
                    ?: throw IllegalArgumentException("Missing stimulusLeftBase64")
                val rightB64 = params.getString("stimulusRightBase64") ?: leftB64
                val requestedRate = if (params.hasKey("sampleRate")) params.getInt("sampleRate") else resolveHardwareSampleRate()
                val preRollMs = if (params.hasKey("preRollMs")) params.getInt("preRollMs") else 250
                val postRollMs = if (params.hasKey("postRollMs")) params.getInt("postRollMs") else 450

                val leftSamples = decodeBase64Float32(leftB64)
                val rightSamples = decodeBase64Float32(rightB64)
                val stimFrames = min(leftSamples.size, rightSamples.size)
                if (stimFrames <= 0) {
                    throw IllegalArgumentException("Stimulus buffer is empty.")
                }

                val preRollFrames = max(512, (requestedRate * preRollMs) / 1000)
                val postRollFrames = max(512, (requestedRate * postRollMs) / 1000)
                val totalRecordFrames = preRollFrames + stimFrames + postRollFrames

                val (record, _) = createBestAudioRecord(requestedRate, 8192)
                    ?: throw IllegalStateException("Unable to open hardware AudioRecord at $requestedRate Hz.")

                val actualSampleRate = record.sampleRate
                val targetInput = resolvePreferredInputDevice()
                if (targetInput != null) {
                    record.setPreferredDevice(targetInput)
                }

                // Interleave stereo stimulus
                val interleaved = FloatArray(stimFrames * 2)
                for (i in 0 until stimFrames) {
                    interleaved[i * 2] = leftSamples[i]
                    interleaved[i * 2 + 1] = rightSamples[i]
                }

                val minTrackBytes = AudioTrack.getMinBufferSize(
                    actualSampleRate,
                    AudioFormat.CHANNEL_OUT_STEREO,
                    AudioFormat.ENCODING_PCM_FLOAT
                )
                val trackBuilder = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setSampleRate(actualSampleRate)
                            .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                            .build()
                    )
                    .setBufferSizeInBytes(max(minTrackBytes, 8192 * 8))
                    .setTransferMode(AudioTrack.MODE_STREAM)

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    trackBuilder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                }
                val track = trackBuilder.build()

                val recorded = FloatArray(totalRecordFrames)
                var recordedFrames = 0
                var clippedCount = 0
                val playbackStartNano = AtomicReference(0L)
                val firstCaptureAfterPlayNano = AtomicReference(0L)

                try {
                    record.startRecording()
                    if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                        throw IllegalStateException("AudioRecord failed to enter recording state.")
                    }

                    // 1. Capture pre-roll ambient noise floor before starting playback
                    val chunk = FloatArray(1024)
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

                    // 2. Launch playback thread simultaneously with continuous input drain
                    val playError = AtomicReference<Exception?>(null)
                    val playThread = Thread({
                        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
                        try {
                            track.play()
                            playbackStartNano.set(System.nanoTime())
                            var writtenFloats = 0
                            val writeStep = 2048 // 1024 stereo frames
                            while (writtenFloats < interleaved.size) {
                                val count = min(writeStep, interleaved.size - writtenFloats)
                                val w = track.write(interleaved, writtenFloats, count, AudioTrack.WRITE_BLOCKING)
                                if (w <= 0) break
                                writtenFloats += w
                            }
                        } catch (e: Exception) {
                            playError.set(e)
                        }
                    }, "DSPStimulusPlayThread")

                    playThread.start()

                    // 3. Continue capturing continuously until totalRecordFrames completed
                    while (recordedFrames < totalRecordFrames) {
                        val toRead = min(chunk.size, totalRecordFrames - recordedFrames)
                        val read = record.read(chunk, 0, toRead, AudioRecord.READ_BLOCKING)
                        if (read <= 0) break
                        if (playbackStartNano.get() > 0L && firstCaptureAfterPlayNano.get() == 0L) {
                            firstCaptureAfterPlayNano.set(System.nanoTime())
                        }
                        for (i in 0 until read) {
                            val s = chunk[i]
                            if (abs(s) >= 0.999f) clippedCount++
                            recorded[recordedFrames + i] = s
                        }
                        recordedFrames += read
                    }

                    playThread.join(3000)
                    playError.get()?.let { throw it }

                    // Estimate hardware output latency via AudioTimestamp when supported
                    val ts = AudioTimestamp()
                    val estLatencyMs = if (track.getTimestamp(ts) && ts.framePosition > 0) {
                        val framesPerBufferStr = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)
                        val framesPerBuf = framesPerBufferStr?.toIntOrNull() ?: 256
                        (framesPerBuf.toDouble() * 2.0 / actualSampleRate.toDouble()) * 1000.0
                    } else {
                        val framesPerBufferStr = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)
                        val framesPerBuf = framesPerBufferStr?.toIntOrNull() ?: 256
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
                        track.pause()
                        track.flush()
                        track.stop()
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
            val sanitizedName = rawName.replace(Regex("[^A-Za-z0-9._-]"), "_")
                .let { if (it.endsWith(".pdf", ignoreCase = true)) it else "$it.pdf" }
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

            // 2. On Android 10+ (API 29+), also write a copy to public Downloads/DSPCorrectionPro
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
                    // Keep internalFile.absolutePath fallback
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

    private fun resolveHardwareSampleRate(): Int {
        val nativeProp = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull()
        val candidates = listOfNotNull(48000, nativeProp, 44100).distinct()
        for (rate in candidates) {
            val minBuf = AudioRecord.getMinBufferSize(
                rate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_FLOAT
            )
            if (minBuf > 0) return rate
        }
        return 44100
    }

    private fun isUnprocessedAudioSupported(): Boolean {
        val prop = audioManager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED)
        return prop.equals("true", ignoreCase = true)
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

    private fun resolvePreferredInputDevice(): AudioDeviceInfo? {
        val inputs = audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)
        val prefId = preferredInputDeviceId
        if (prefId != null) {
            inputs.firstOrNull { it.id == prefId }?.let { return it }
        }
        return null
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
        26, // TYPE_BLE_HEADSET (API 31)
        27  // TYPE_BLE_SPEAKER (API 31)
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
        val label = when (info.type) {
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
        return label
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
        val rawInputs = audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)
            .filter { it.isSource && it.type != AudioDeviceInfo.TYPE_TELEPHONY && it.type != AudioDeviceInfo.TYPE_FM_TUNER }

        val inputsArray = Arguments.createArray()
        var firstExternalOrDefault: AudioDeviceInfo? = null

        rawInputs.forEachIndexed { idx, dev ->
            val cat = classifyInputCategory(dev.type)
            if (firstExternalOrDefault == null && (cat == "usb" || cat == "wired")) {
                firstExternalOrDefault = dev
            }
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

        val activeInput = resolvePreferredInputDevice()
            ?: firstExternalOrDefault
            ?: rawInputs.firstOrNull()

        val selectedId = activeInput?.id?.toString() ?: "default"
        val selectedName = activeInput?.let { friendlyInputName(it) } ?: "Internal Microphone"
        val selectedCat = activeInput?.let { classifyInputCategory(it.type) } ?: "internal"

        // Determine active output route (prioritize external routes: Bluetooth / USB / Wired over built-in speaker)
        val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { it.isSink }
        val activeOutput = outputs.firstOrNull { classifyOutputCategory(it.type) == "bluetooth" }
            ?: outputs.firstOrNull { classifyOutputCategory(it.type) == "usb" }
            ?: outputs.firstOrNull { classifyOutputCategory(it.type) == "wired" }
            ?: outputs.firstOrNull { classifyOutputCategory(it.type) == "speaker" }
            ?: outputs.firstOrNull()

        val outCat = activeOutput?.let { classifyOutputCategory(it.type) } ?: "speaker"
        val outName = activeOutput?.let { friendlyOutputName(it) } ?: "Device Speaker"
        val sr = resolveHardwareSampleRate()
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

    override fun onHostResume() {}

    override fun onHostPause() {}

    override fun onHostDestroy() {
        stopLiveCaptureInternal()
        stopSignalGeneratorInternal()
        try {
            audioManager.unregisterAudioDeviceCallback(deviceCallback)
        } catch (_: Exception) {}
    }
}
