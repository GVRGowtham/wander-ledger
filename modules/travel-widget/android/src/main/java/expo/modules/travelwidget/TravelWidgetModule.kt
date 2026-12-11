package expo.modules.travelwidget

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TravelWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TravelWidget")

    AsyncFunction("updateWidget") { jsonPayload: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      val prefs = context.getSharedPreferences(
        TravelWidgetProvider.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit()
        .putString(TravelWidgetProvider.KEY_PAYLOAD_JSON, jsonPayload)
        .apply()
      TravelWidgetProvider.notifyWidgetDataChanged(context)
      true
    }

    AsyncFunction("clearWidget") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      val prefs = context.getSharedPreferences(
        TravelWidgetProvider.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit()
        .remove(TravelWidgetProvider.KEY_PAYLOAD_JSON)
        .apply()
      TravelWidgetProvider.notifyWidgetDataChanged(context)
      true
    }
  }
}
