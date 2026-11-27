/**
 * Signs local release builds (`./gradlew assembleRelease`) with your own keystore
 * instead of the public debug key. Values come from ~/.gradle/gradle.properties
 * or -P flags:
 *   FH_RELEASE_STORE_FILE, FH_RELEASE_STORE_PASSWORD, FH_RELEASE_KEY_ALIAS, FH_RELEASE_KEY_PASSWORD
 * If they are not set, the template's default signing is left untouched
 * (EAS cloud builds manage signing themselves).
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// family-hub-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents;
    if (g.includes(MARK)) return cfg;
    g = g.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ${MARK}
        release {
            if (project.hasProperty('FH_RELEASE_STORE_FILE')) {
                storeFile file(FH_RELEASE_STORE_FILE)
                storePassword FH_RELEASE_STORE_PASSWORD
                keyAlias FH_RELEASE_KEY_ALIAS
                keyPassword FH_RELEASE_KEY_PASSWORD
            }
        }`,
    );
    g = g.replace(
      /(release\s*\{\s*\n(?:\s*\/\/.*\n)*\s*)signingConfig signingConfigs\.debug/,
      `$1signingConfig project.hasProperty('FH_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug`,
    );
    cfg.modResults.contents = g;
    return cfg;
  });
};
