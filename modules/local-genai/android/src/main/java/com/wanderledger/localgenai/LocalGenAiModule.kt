package com.wanderledger.localgenai

import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Lightweight on-device Gemini Nano bridge backed by Android AICore and
 * Google's official ML Kit GenAI Prompt API (`com.google.mlkit:genai-prompt`).
 *
 * Adds 0 MB of model weights to the AAB; degrades safely to `"unavailable"` on
 * devices without AICore / Gemini Nano support, and exposes live AICore
 * download progress + human-readable error reporting.
 */
class LocalGenAiModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  @Volatile
  private var client: GenerativeModel? = null

  @Volatile
  private var downloadJob: Job? = null
  @Volatile
  private var isDownloadRunning: Boolean = false
  @Volatile
  private var bytesDownloaded: Long = 0L
  @Volatile
  private var totalBytes: Long = 0L
  @Volatile
  private var lastError: String? = null

  private fun getOrCreateClient(): GenerativeModel? {
    val existing = client
    if (existing != null) return existing
    return synchronized(this) {
      val again = client
      if (again != null) return@synchronized again
      try {
        val created = Generation.getClient()
        client = created
        created
      } catch (_: Throwable) {
        null
      }
    }
  }

  private fun mapStatus(status: Int): String = when (status) {
    FeatureStatus.AVAILABLE -> "available"
    FeatureStatus.DOWNLOADABLE -> "downloadable"
    FeatureStatus.DOWNLOADING -> "downloading"
    else -> "unavailable"
  }

  private fun describeDownloadError(err: Throwable): String {
    if (err is GenAiException) {
      val code = err.errorCode
      val rawMsg = err.message?.trim().orEmpty()
      val friendly = when (code) {
        GenAiException.ErrorCode.NOT_ENOUGH_DISK_SPACE ->
          "Not enough free storage space for Gemini Nano."
        GenAiException.ErrorCode.BUSY ->
          "Android AICore is currently busy. Try again in a minute."
        GenAiException.ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED ->
          "Battery quota reached — plug in your charger and retry."
        GenAiException.ErrorCode.BACKGROUND_USE_BLOCKED ->
          "Keep Wanderer's Ledger open briefly while starting the download."
        GenAiException.ErrorCode.AICORE_INCOMPATIBLE,
        GenAiException.ErrorCode.NOT_AVAILABLE ->
          "Android AICore needs an update in Play Store or does not support Gemini Nano yet."
        else ->
          if (rawMsg.isNotEmpty()) rawMsg else "Android AICore paused the download (check Wi-Fi & battery level)."
      }
      return "$friendly (code $code)"
    }
    return err.message?.takeIf { it.isNotBlank() }
      ?: "Android AICore could not start the download (check Wi-Fi & battery level)."
  }

  private fun buildStateMap(effectiveStatus: String): Map<String, Any?> = mapOf(
    "status" to effectiveStatus,
    "bytesDownloaded" to bytesDownloaded.toDouble(),
    "totalBytes" to totalBytes.toDouble(),
    "error" to lastError
  )

  private fun launchBackgroundDownload(model: GenerativeModel) {
    synchronized(this) {
      if (isDownloadRunning && downloadJob?.isActive == true) {
        return
      }
      isDownloadRunning = true
      bytesDownloaded = 0L
      totalBytes = 0L
      lastError = null
      downloadJob = scope.launch {
        try {
          model.download().collect { status ->
            when (status) {
              is DownloadStatus.DownloadStarted -> {
                totalBytes = status.bytesToDownload
                bytesDownloaded = 0L
                lastError = null
              }
              is DownloadStatus.DownloadProgress -> {
                bytesDownloaded = status.totalBytesDownloaded
                lastError = null
              }
              DownloadStatus.DownloadCompleted -> {
                if (totalBytes > 0L) {
                  bytesDownloaded = totalBytes
                }
                lastError = null
                isDownloadRunning = false
              }
              is DownloadStatus.DownloadFailed -> {
                lastError = describeDownloadError(status.e)
                isDownloadRunning = false
              }
            }
          }
        } catch (t: Throwable) {
          lastError = describeDownloadError(t)
        } finally {
          isDownloadRunning = false
        }
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("LocalGenAi")

    AsyncFunction("getStatusAsync") { promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null) {
            promise.resolve("unavailable")
            return@launch
          }
          val status = model.checkStatus()
          if (status == FeatureStatus.AVAILABLE) {
            isDownloadRunning = false
            lastError = null
          }
          promise.resolve(mapStatus(status))
        } catch (_: Throwable) {
          promise.resolve("unavailable")
        }
      }
    }

    AsyncFunction("getDownloadStateAsync") { promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null) {
            promise.resolve(buildStateMap("unavailable"))
            return@launch
          }
          val raw = model.checkStatus()
          if (raw == FeatureStatus.AVAILABLE) {
            isDownloadRunning = false
            lastError = null
            promise.resolve(buildStateMap("available"))
            return@launch
          }
          val mapped = mapStatus(raw)
          val effective = if (isDownloadRunning && mapped == "downloadable") "downloading" else mapped
          promise.resolve(buildStateMap(effective))
        } catch (t: Throwable) {
          lastError = describeDownloadError(t)
          promise.resolve(buildStateMap("unavailable"))
        }
      }
    }

    AsyncFunction("startDownloadAsync") { promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null) {
            lastError = "Android AICore is not available on this device."
            promise.resolve(buildStateMap("unavailable"))
            return@launch
          }
          when (val current = model.checkStatus()) {
            FeatureStatus.AVAILABLE -> {
              isDownloadRunning = false
              lastError = null
              promise.resolve(buildStateMap("available"))
            }
            FeatureStatus.DOWNLOADABLE, FeatureStatus.DOWNLOADING -> {
              launchBackgroundDownload(model)
              promise.resolve(buildStateMap("downloading"))
            }
            else -> {
              lastError = "Gemini Nano is not supported on this device."
              promise.resolve(buildStateMap(mapStatus(current)))
            }
          }
        } catch (t: Throwable) {
          lastError = describeDownloadError(t)
          promise.resolve(buildStateMap("downloadable"))
        }
      }
    }

    AsyncFunction("downloadModelAsync") { promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null) {
            promise.resolve(false)
            return@launch
          }
          when (model.checkStatus()) {
            FeatureStatus.AVAILABLE -> promise.resolve(true)
            FeatureStatus.DOWNLOADABLE, FeatureStatus.DOWNLOADING -> {
              launchBackgroundDownload(model)
              promise.resolve(false)
            }
            else -> promise.resolve(false)
          }
        } catch (_: Throwable) {
          promise.resolve(false)
        }
      }
    }

    AsyncFunction("generateTextAsync") { prompt: String, temperature: Double, maxOutputTokens: Int, promise: Promise ->
      scope.launch {
        try {
          val trimmed = prompt.trim()
          if (trimmed.isEmpty()) {
            promise.resolve(null)
            return@launch
          }
          val model = getOrCreateClient()
          if (model == null) {
            promise.resolve(null)
            return@launch
          }
          if (model.checkStatus() != FeatureStatus.AVAILABLE) {
            promise.resolve(null)
            return@launch
          }
          val request = generateContentRequest(TextPart(trimmed)) {
            this.temperature = temperature.toFloat().coerceIn(0f, 1f)
            if (maxOutputTokens > 0) {
              this.maxOutputTokens = maxOutputTokens
            }
          }
          val response = model.generateContent(request)
          val text = response.candidates.firstOrNull()?.text?.trim()
          promise.resolve(if (text.isNullOrEmpty()) null else text)
        } catch (_: Throwable) {
          promise.resolve(null)
        }
      }
    }

    OnDestroy {
      try {
        downloadJob?.cancel()
        scope.cancel()
      } catch (_: Throwable) {
        // Ignore cancellation errors
      }
      synchronized(this@LocalGenAiModule) {
        try {
          client?.close()
        } catch (_: Throwable) {
          // Ignore close errors
        }
        client = null
        isDownloadRunning = false
      }
    }
  }
}
