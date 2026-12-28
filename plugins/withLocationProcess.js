/**
 * Native setup for modules/family-location:
 *  - its background process (":location") skips starting React Native, so it stays tiny
 *  - Android 8 or newer
 */
const { withMainApplication, withGradleProperties } = require('expo/config-plugins');

const MARK = '// family-hub-location-process';

module.exports = function withLocationProcess(config) {
  config = withMainApplication(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    const guard = `super.onCreate()
    ${MARK}: no React Native in the background process
    if (inLocationProcess()) return`;
    if (!/override fun onCreate\(\) \{\s*super\.onCreate\(\)/.test(src)) throw new Error('withLocationProcess: MainApplication.onCreate not found');
    src = src.replace(/super\.onCreate\(\)/, guard);
    src = src.replace(/super\.onConfigurationChanged\(newConfig\)/, 'super.onConfigurationChanged(newConfig)\n    if (inLocationProcess()) return');
    src = src.replace(
      /\n\}\s*$/,
      `

  private fun inLocationProcess(): Boolean =
    try {
      java.io.File("/proc/self/cmdline").readText().trim('\\u0000', ' ').endsWith(":location")
    } catch (e: java.io.IOException) {
      false
    }
}
`,
    );
    cfg.modResults.contents = src;
    return cfg;
  });
  return withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((p) => !(p.type === 'property' && p.key === 'android.minSdkVersion'));
    cfg.modResults.push({ type: 'property', key: 'android.minSdkVersion', value: '26' });
    return cfg;
  });
};
