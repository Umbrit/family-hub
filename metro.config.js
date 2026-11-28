// Learn more: https://docs.expo.dev/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// FH_DEMO=1 swaps the real backend for in-memory demo data. Used only for the
// browser preview / screenshots; never set for app builds or OTA updates.
if (process.env.FH_DEMO === '1') {
  const real = path.join(__dirname, 'src', 'lib', 'supabase.ts');
  const demo = path.join(__dirname, 'src', 'demo', 'demoSupabase.ts');
  const upstream = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    const res = (upstream ?? context.resolveRequest)(context, moduleName, platform);
    if (res && res.type === 'sourceFile' && res.filePath === real && context.originModulePath !== demo) {
      return { type: 'sourceFile', filePath: demo };
    }
    return res;
  };
}

module.exports = config;
