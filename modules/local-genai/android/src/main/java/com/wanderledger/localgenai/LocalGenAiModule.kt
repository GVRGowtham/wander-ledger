package com.wanderledger.localgenai

import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Lightweight on-device Gemini Nano bridge backed by Android AICore and
 * Google's official ML Kit GenAI Prompt API (`com.google.mlkit:genai-prompt`).
 *
 * Adds 0 MB of model weights to the AAB; degrades safely to `"unavailable"` on
 * devices without AICore / Gemini Nano support.
 */
class LocalGenAiModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  @Volatile
  private var client: GenerativeModel? = null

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
          promise.resolve(mapStatus(status))
        } catch (_: Throwable) {
          promise.resolve("unavailable")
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
            FeatureStatus.AVAILABLE -> {
              promise.resolve(true)
              return@launch
            }
            FeatureStatus.DOWNLOADABLE, FeatureStatus.DOWNLOADING -> {
              var completed = false
              model.download().collect { status ->
                when (status) {
                  is DownloadStatus.DownloadCompleted -> {
                    completed = true
                  }
                  is DownloadStatus.DownloadFailed -> {
                    completed = false
                  }
                  else -> Unit
                }
              }
              val finalReady = completed || model.checkStatus() == FeatureStatus.AVAILABLE
              promise.resolve(finalReady)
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
      }
    }
  }
}
