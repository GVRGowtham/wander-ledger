export interface TravelWidgetPayload {
  mode: 'active' | 'upcoming' | 'idle';
  tripId?: string;
  statusBadge: string;
  tripTitle: string;
  headline: string;
  subtitle: string;
  cardUri: string;
  quickAddUri: string;
  vaultUri: string;
  updatedAt: string;
}

interface TravelWidgetNative {
  updateWidget(jsonPayload: string): Promise<boolean>;
  clearWidget(): Promise<boolean>;
}

function getNativeTravelWidget(): TravelWidgetNative | null {
  try {
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    if (typeof core.requireOptionalNativeModule !== 'function') {
      return null;
    }
    return core.requireOptionalNativeModule<TravelWidgetNative>('TravelWidget');
  } catch {
    return null;
  }
}

/**
 * Persists the latest Travel Companion widget payload to Android SharedPreferences
 * and broadcasts APPWIDGET_UPDATE so placed 4×2 Home Screen widgets refresh immediately.
 * Gracefully no-ops in Jest/Node/iOS/Expo Go.
 */
export async function updateTravelWidgetAsync(
  payload: TravelWidgetPayload
): Promise<boolean> {
  const nativeMod = getNativeTravelWidget();
  if (!nativeMod || typeof nativeMod.updateWidget !== 'function') {
    return false;
  }
  try {
    return await nativeMod.updateWidget(JSON.stringify(payload));
  } catch {
    return false;
  }
}

/**
 * Clears cached widget payload and resets any placed Android Home Screen widget
 * back to its welcoming idle state.
 */
export async function clearTravelWidgetAsync(): Promise<boolean> {
  const nativeMod = getNativeTravelWidget();
  if (!nativeMod || typeof nativeMod.clearWidget !== 'function') {
    return false;
  }
  try {
    return await nativeMod.clearWidget();
  } catch {
    return false;
  }
}
