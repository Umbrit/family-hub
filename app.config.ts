import type { ExpoConfig, ConfigContext } from 'expo/config';

// Values come from .env (see .env.example) or EAS environment variables.
const IOS_BUNDLE_ID = process.env.IOS_BUNDLE_ID ?? 'com.familyhub.app';
const ANDROID_PACKAGE = process.env.ANDROID_PACKAGE ?? 'com.familyhub.app';
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID;
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
// Bump RUNTIME_VERSION only when native code changes (then ship a new APK);
// JS-only changes go out silently as over-the-air updates for the same runtime.
const RUNTIME_VERSION = '2';
const VERSION_NAME = process.env.FH_VERSION_NAME ?? '1.2.0';
const VERSION_CODE = Number(process.env.FH_VERSION_CODE ?? 3);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Family Hub',
  slug: 'family-hub',
  scheme: 'familyhub',
  version: VERSION_NAME,
  runtimeVersion: RUNTIME_VERSION,
  updates: SUPABASE_URL
    ? { url: `${SUPABASE_URL}/functions/v1/updates`, enabled: true, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0 }
    : { enabled: false },
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: false,
    bundleIdentifier: IOS_BUNDLE_ID,
    buildNumber: '1',
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      UIBackgroundModes: ['location', 'fetch', 'remote-notification'],
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    versionCode: VERSION_CODE,
    adaptiveIcon: {
      backgroundColor: '#4F46E5',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'POST_NOTIFICATIONS',
      'RECEIVE_BOOT_COMPLETED',
      'REQUEST_INSTALL_PACKAGES',
    ],
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    predictiveBackGestureEnabled: false,
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-status-bar',
    'expo-font',
    [
      'expo-splash-screen',
      { image: './assets/splash-icon.png', imageWidth: 200, resizeMode: 'contain', backgroundColor: '#4F46E5' },
    ],
    [
      'expo-location',
      {
        locationAlwaysAndWhenInUsePermission:
          'Family Hub shares your location with your family circle, even when the app is closed, so they know you got there safely.',
        locationWhenInUsePermission:
          'Family Hub shows your family on the map and shares your location with your circle.',
        motionUsagePermission: 'Family Hub uses motion data to detect drives and save battery.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
        androidForegroundServiceIcon: './assets/notification-icon.png',
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: '#4F46E5',
        defaultChannel: 'alerts',
        enableBackgroundRemoteNotifications: true,
      },
    ],
    '@maplibre/maplibre-react-native',
    './plugins/withReleaseSigning',
    './plugins/withLocationProcess',
  ],
  experiments: { typedRoutes: false },
  extra: {
    eas: EAS_PROJECT_ID ? { projectId: EAS_PROJECT_ID } : undefined,
  },
});
