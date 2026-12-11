package expo.modules.travelwidget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONObject

class TravelWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    for (appWidgetId in appWidgetIds) {
      updateSingleWidget(context, appWidgetManager, appWidgetId)
    }
  }

  companion object {
    const val PREFS_NAME = "wanderledger_widget_v1"
    const val KEY_PAYLOAD_JSON = "payload_json"

    private const val DEFAULT_STATUS = "WANDERER'S LEDGER"
    private const val DEFAULT_TITLE = "Where to next? 🌍"
    private const val DEFAULT_HEADLINE = "Start your next offline travelogue"
    private const val DEFAULT_SUBTITLE = "Tap Quick Add to log an expense or open your Vault"
    private const val DEFAULT_CARD_URI = "wanderledger://home"
    private const val DEFAULT_QUICK_ADD_URI = "wanderledger://quick-add"
    private const val DEFAULT_VAULT_URI = "wanderledger://vault"

    fun notifyWidgetDataChanged(context: Context) {
      val appWidgetManager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, TravelWidgetProvider::class.java)
      val widgetIds = appWidgetManager.getAppWidgetIds(component)

      if (widgetIds.isNotEmpty()) {
        for (widgetId in widgetIds) {
          updateSingleWidget(context, appWidgetManager, widgetId)
        }
        val broadcastIntent = Intent(context, TravelWidgetProvider::class.java).apply {
          action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
          putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, widgetIds)
        }
        context.sendBroadcast(broadcastIntent)
      }
    }

    private fun updateSingleWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int
    ) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val rawJson = prefs.getString(KEY_PAYLOAD_JSON, null)

      var statusBadge = DEFAULT_STATUS
      var tripTitle = DEFAULT_TITLE
      var headline = DEFAULT_HEADLINE
      var subtitle = DEFAULT_SUBTITLE
      var cardUri = DEFAULT_CARD_URI
      var quickAddUri = DEFAULT_QUICK_ADD_URI
      var vaultUri = DEFAULT_VAULT_URI

      if (!rawJson.isNullOrBlank()) {
        try {
          val obj = JSONObject(rawJson)
          statusBadge = obj.optString("statusBadge", DEFAULT_STATUS).ifBlank { DEFAULT_STATUS }
          tripTitle = obj.optString("tripTitle", DEFAULT_TITLE).ifBlank { DEFAULT_TITLE }
          headline = obj.optString("headline", DEFAULT_HEADLINE).ifBlank { DEFAULT_HEADLINE }
          subtitle = obj.optString("subtitle", DEFAULT_SUBTITLE).ifBlank { DEFAULT_SUBTITLE }
          cardUri = obj.optString("cardUri", DEFAULT_CARD_URI).ifBlank { DEFAULT_CARD_URI }
          quickAddUri =
            obj.optString("quickAddUri", DEFAULT_QUICK_ADD_URI).ifBlank { DEFAULT_QUICK_ADD_URI }
          vaultUri = obj.optString("vaultUri", DEFAULT_VAULT_URI).ifBlank { DEFAULT_VAULT_URI }
        } catch (_: Throwable) {
          // Keep friendly defaults on malformed JSON
        }
      }

      val views = RemoteViews(context.packageName, R.layout.widget_travel_companion)
      views.setTextViewText(R.id.widget_status_badge, statusBadge)
      views.setTextViewText(R.id.widget_trip_title, tripTitle)
      views.setTextViewText(R.id.widget_headline, headline)
      views.setTextViewText(R.id.widget_subtitle, subtitle)

      views.setOnClickPendingIntent(
        R.id.widget_root,
        buildDeepLinkPendingIntent(context, cardUri, appWidgetId * 10 + 1)
      )
      views.setOnClickPendingIntent(
        R.id.widget_btn_quick_add,
        buildDeepLinkPendingIntent(context, quickAddUri, appWidgetId * 10 + 2)
      )
      views.setOnClickPendingIntent(
        R.id.widget_btn_vault,
        buildDeepLinkPendingIntent(context, vaultUri, appWidgetId * 10 + 3)
      )

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }

    private fun buildDeepLinkPendingIntent(
      context: Context,
      uriString: String,
      requestCode: Int
    ): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
        setPackage(context.packageName)
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        )
      }
      return PendingIntent.getActivity(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
  }
}
