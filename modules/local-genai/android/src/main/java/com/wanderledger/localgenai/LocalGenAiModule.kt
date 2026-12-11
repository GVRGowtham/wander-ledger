package com.wanderledger.localgenai

import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.ExperimentalGenAiApi
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.FunctionArgValue
import com.google.mlkit.genai.common.FunctionCall
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Content
import com.google.mlkit.genai.prompt.Feature
import com.google.mlkit.genai.prompt.FunctionCallPart
import com.google.mlkit.genai.prompt.FunctionResponsePart
import com.google.mlkit.genai.prompt.GenerateContentRequest
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.SystemInstruction
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import com.google.mlkit.genai.schema.tools.FunctionDeclaration
import com.google.mlkit.genai.schema.tools.FunctionSchema
import com.google.mlkit.genai.schema.tools.FunctionType
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lightweight on-device Gemini Nano bridge backed by Android AICore and
 * Google's official ML Kit GenAI Prompt + Schema APIs (`com.google.mlkit:genai-prompt:1.0.0`,
 * `com.google.mlkit:genai-schema:1.0.0`).
 *
 * Capabilities:
 * - Tier 1 (Gemini Nano 4+): Native multi-turn `List<Content>`, `SystemInstruction`,
 *   on-device session prefix caching (`sessionId`), and typed runtime `FunctionDeclaration`
 *   tool calling (`FunctionCallPart` / `FunctionResponsePart`).
 * - Tier 2 (Gemini Nano v2/v3): Single-turn `generateTextAsync` with live AICore download progress.
 * - Degrades safely to `"unavailable"` on devices without AICore support (0 MB bundled weights).
 */
@OptIn(ExperimentalGenAiApi::class)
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

  // --- JSON <-> ML Kit Schema & FunctionCall conversion helpers ---

  private fun parseFunctionType(raw: String?): Int = when (raw?.lowercase()) {
    "string" -> FunctionType.STRING
    "number" -> FunctionType.NUMBER
    "integer" -> FunctionType.INTEGER
    "boolean" -> FunctionType.BOOLEAN
    "array" -> FunctionType.ARRAY
    "object" -> FunctionType.OBJECT
    else -> FunctionType.STRING
  }

  private fun parseFunctionSchema(obj: JSONObject): FunctionSchema {
    val type = parseFunctionType(obj.optString("type", "object"))
    val description = if (obj.has("description") && !obj.isNull("description")) {
      obj.optString("description")
    } else null

    val properties: Map<String, FunctionSchema>? = obj.optJSONObject("properties")?.let { propsObj ->
      val map = LinkedHashMap<String, FunctionSchema>()
      val keys = propsObj.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        propsObj.optJSONObject(k)?.let { propSchemaObj ->
          map[k] = parseFunctionSchema(propSchemaObj)
        }
      }
      if (map.isEmpty()) null else map
    }

    val required: List<String>? = obj.optJSONArray("required")?.let { arr ->
      val list = ArrayList<String>(arr.length())
      for (i in 0 until arr.length()) {
        val s = arr.optString(i)
        if (s.isNotEmpty()) list.add(s)
      }
      if (list.isEmpty()) null else list
    }

    val enumValues: List<String>? = obj.optJSONArray("enum")?.let { arr ->
      val list = ArrayList<String>(arr.length())
      for (i in 0 until arr.length()) {
        val s = arr.optString(i)
        if (s.isNotEmpty()) list.add(s)
      }
      if (list.isEmpty()) null else list
    }

    val items: FunctionSchema? = obj.optJSONObject("items")?.let { parseFunctionSchema(it) }

    return FunctionSchema(
      type = type,
      description = description,
      properties = properties,
      required = required,
      enum = enumValues,
      items = items
    )
  }

  private fun parseToolDeclarations(toolsArr: JSONArray?): List<FunctionDeclaration> {
    if (toolsArr == null || toolsArr.length() == 0) return emptyList()
    val result = ArrayList<FunctionDeclaration>(toolsArr.length())
    for (i in 0 until toolsArr.length()) {
      val tObj = toolsArr.optJSONObject(i) ?: continue
      val name = tObj.optString("name").trim()
      val description = tObj.optString("description").trim()
      if (name.isEmpty()) continue
      val paramsObj = tObj.optJSONObject("parameters")
      val paramsSchema = if (paramsObj != null) parseFunctionSchema(paramsObj) else null
      result.add(
        FunctionDeclaration(
          name = name,
          description = description,
          parameters = paramsSchema
        )
      )
    }
    return result
  }

  private fun jsonToFunctionArgValue(raw: Any?): FunctionArgValue = when (raw) {
    is Boolean -> FunctionArgValue.BoolValue(raw)
    is Int -> FunctionArgValue.IntValue(raw)
    is Long -> FunctionArgValue.LongValue(raw)
    is Double -> FunctionArgValue.DoubleValue(raw)
    is Float -> FunctionArgValue.DoubleValue(raw.toDouble())
    is JSONArray -> {
      val list = ArrayList<FunctionArgValue>(raw.length())
      for (i in 0 until raw.length()) {
        list.add(jsonToFunctionArgValue(raw.opt(i)))
      }
      FunctionArgValue.ListValue(list)
    }
    is JSONObject -> {
      val map = LinkedHashMap<String, FunctionArgValue>()
      val keys = raw.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        map[k] = jsonToFunctionArgValue(raw.opt(k))
      }
      FunctionArgValue.MapValue(map)
    }
    null, JSONObject.NULL -> FunctionArgValue.StringValue("")
    else -> FunctionArgValue.StringValue(raw.toString())
  }

  private fun functionArgValueToJson(v: FunctionArgValue?): Any = when (v) {
    is FunctionArgValue.StringValue -> v.value
    is FunctionArgValue.IntValue -> v.value
    is FunctionArgValue.LongValue -> v.value
    is FunctionArgValue.DoubleValue -> v.value
    is FunctionArgValue.BoolValue -> v.value
    is FunctionArgValue.ListValue -> {
      val arr = JSONArray()
      for (item in v.values) arr.put(functionArgValueToJson(item))
      arr
    }
    is FunctionArgValue.MapValue -> {
      val obj = JSONObject()
      for ((k, child) in v.map) obj.put(k, functionArgValueToJson(child))
      obj
    }
    null -> JSONObject.NULL
  }

  private fun jsonObjectToPlainMap(obj: JSONObject?): Map<String, Any> {
    if (obj == null) return emptyMap()
    val map = LinkedHashMap<String, Any>()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      val v = obj.opt(k)
      if (v != null && v != JSONObject.NULL) {
        map[k] = jsonToPlainAny(v)
      }
    }
    return map
  }

  private fun jsonToPlainAny(v: Any): Any = when (v) {
    is JSONObject -> jsonObjectToPlainMap(v)
    is JSONArray -> {
      val list = ArrayList<Any>(v.length())
      for (i in 0 until v.length()) {
        val item = v.opt(i)
        if (item != null && item != JSONObject.NULL) {
          list.add(jsonToPlainAny(item))
        }
      }
      list
    }
    else -> v
  }

  private fun parseContents(contentsArr: JSONArray?): List<Content> {
    if (contentsArr == null || contentsArr.length() == 0) return emptyList()
    val contents = ArrayList<Content>(contentsArr.length())
    for (i in 0 until contentsArr.length()) {
      val cObj = contentsArr.optJSONObject(i) ?: continue
      val roleStr = cObj.optString("role", "user").lowercase()
      val role = if (roleStr == "model" || roleStr == "assistant") {
        Content.Role.MODEL
      } else {
        Content.Role.USER
      }
      val partsArr = cObj.optJSONArray("parts") ?: continue
      val builder = Content.builder().role(role)
      var added = 0
      for (j in 0 until partsArr.length()) {
        val pObj = partsArr.optJSONObject(j) ?: continue
        when (pObj.optString("type", "text").lowercase()) {
          "text" -> {
            val txt = pObj.optString("text", "")
            if (txt.isNotEmpty()) {
              builder.addPart(TextPart(txt))
              added++
            }
          }
          "functioncall" -> {
            val name = pObj.optString("name", "").trim()
            if (name.isNotEmpty()) {
              val id = if (pObj.has("id") && !pObj.isNull("id")) pObj.optString("id") else null
              val argsObj = pObj.optJSONObject("args")
              val argMap = LinkedHashMap<String, FunctionArgValue>()
              if (argsObj != null) {
                val keys = argsObj.keys()
                while (keys.hasNext()) {
                  val k = keys.next()
                  argMap[k] = jsonToFunctionArgValue(argsObj.opt(k))
                }
              }
              builder.addPart(FunctionCallPart(FunctionCall(name = name, arguments = argMap, id = id)))
              added++
            }
          }
          "functionresponse" -> {
            val name = pObj.optString("name", "").trim()
            if (name.isNotEmpty()) {
              val id = if (pObj.has("id") && !pObj.isNull("id")) pObj.optString("id") else null
              val respMap = jsonObjectToPlainMap(pObj.optJSONObject("response"))
              builder.addPart(FunctionResponsePart(id = id, name = name, response = respMap))
              added++
            }
          }
        }
      }
      if (added > 0) {
        contents.add(builder.build())
      }
    }
    return contents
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

    AsyncFunction("getCapabilitiesAsync") { promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null) {
            promise.resolve(
              mapOf(
                "status" to "unavailable",
                "modelName" to null,
                "supportsFunctionCalling" to false,
                "supportsSystemPrompt" to false,
                "supportsPrefixCaching" to false,
                "supportsStructuredOutput" to false
              )
            )
            return@launch
          }
          val statusInt = model.checkStatus()
          val statusStr = mapStatus(statusInt)
          if (statusInt == FeatureStatus.AVAILABLE) {
            isDownloadRunning = false
            lastError = null
          }
          val modelName: String? = try {
            model.getBaseModelName().takeIf { it.isNotBlank() }
          } catch (_: Throwable) {
            null
          }
          val features: List<Int> = try {
            if (statusInt == FeatureStatus.AVAILABLE) model.getAvailableFeatures() else emptyList()
          } catch (_: Throwable) {
            emptyList()
          }
          val supportsCaching = features.contains(Feature.PREFIX_CACHING)
          val supportsStructured = features.contains(Feature.STRUCTURED_OUTPUT)
          promise.resolve(
            mapOf(
              "status" to statusStr,
              "modelName" to modelName,
              "supportsFunctionCalling" to features.contains(Feature.FUNCTION_CALLING),
              "supportsSystemPrompt" to features.contains(Feature.SYSTEM_PROMPT),
              "supportsPrefixCaching" to supportsCaching,
              "supportsStructuredOutput" to supportsStructured
            )
          )
        } catch (_: Throwable) {
          promise.resolve(
            mapOf(
              "status" to "unavailable",
              "modelName" to null,
              "supportsFunctionCalling" to false,
              "supportsSystemPrompt" to false,
              "supportsPrefixCaching" to false,
              "supportsStructuredOutput" to false
            )
          )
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

    AsyncFunction("generateChatTurnAsync") { requestJson: String, promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null || model.checkStatus() != FeatureStatus.AVAILABLE) {
            promise.resolve(null)
            return@launch
          }
          val payload = JSONObject(requestJson)
          val contents = parseContents(payload.optJSONArray("contents"))
          if (contents.isEmpty()) {
            promise.resolve(null)
            return@launch
          }

          val reqBuilder = GenerateContentRequest.Builder(contents)
          val sysText = payload.optString("systemInstruction", "").trim()
          if (sysText.isNotEmpty()) {
            reqBuilder.systemInstruction = SystemInstruction(sysText)
          }
          val sid = payload.optString("sessionId", "").trim()
          if (sid.isNotEmpty()) {
            reqBuilder.sessionId = sid
            reqBuilder.enableSessionCacheWrite = true
          }
          if (payload.has("temperature") && !payload.isNull("temperature")) {
            reqBuilder.temperature = payload.optDouble("temperature", 0.1).toFloat().coerceIn(0f, 1f)
          }
          val maxTok = payload.optInt("maxOutputTokens", 240)
          if (maxTok > 0) {
            reqBuilder.maxOutputTokens = maxTok
          }
          val tools = parseToolDeclarations(payload.optJSONArray("tools"))
          if (tools.isNotEmpty()) {
            reqBuilder.setTools(tools)
          }

          val response = model.generateContent(reqBuilder.build())
          val firstCandidate = response.candidates.firstOrNull()
          val outObj = JSONObject()
          val candidateText = firstCandidate?.text?.trim()
          if (!candidateText.isNullOrEmpty()) {
            outObj.put("text", candidateText)
          } else {
            outObj.put("text", JSONObject.NULL)
          }

          val callsArr = JSONArray()
          val fnCalls = firstCandidate?.functionCalls.orEmpty()
          for (fc in fnCalls) {
            val cObj = JSONObject()
            cObj.put("name", fc.name)
            if (!fc.id.isNullOrEmpty()) {
              cObj.put("id", fc.id)
            }
            val argsJson = JSONObject()
            for ((k, v) in fc.arguments) {
              argsJson.put(k, functionArgValueToJson(v))
            }
            cObj.put("args", argsJson)
            callsArr.put(cObj)
          }
          outObj.put("functionCalls", callsArr)
          promise.resolve(outObj.toString())
        } catch (t: Throwable) {
          val errObj = JSONObject()
          errObj.put("error", t.message ?: "Native chat turn failed")
          promise.resolve(errObj.toString())
        }
      }
    }

    AsyncFunction("deleteSessionCacheAsync") { sessionId: String, promise: Promise ->
      scope.launch {
        try {
          val model = getOrCreateClient()
          if (model == null || sessionId.isBlank()) {
            promise.resolve(false)
            return@launch
          }
          val deleted = model.deleteSessionCache(sessionId)
          promise.resolve(deleted)
        } catch (_: Throwable) {
          promise.resolve(false)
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
