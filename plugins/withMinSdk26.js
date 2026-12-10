const { withGradleProperties } = require('expo/config-plugins');

/**
 * Sets `android.minSdkVersion=26` (Android 8.0 Oreo+) in `android/gradle.properties`,
 * required by Google's on-device ML Kit GenAI Prompt API (`com.google.mlkit:genai-prompt`).
 */
function withMinSdk26(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const existing = props.find(
      (item) => item.type === 'property' && item.key === 'android.minSdkVersion'
    );
    if (existing && existing.type === 'property') {
      existing.value = '26';
    } else {
      props.push({
        type: 'property',
        key: 'android.minSdkVersion',
        value: '26',
      });
    }
    return cfg;
  });
}

module.exports = withMinSdk26;
