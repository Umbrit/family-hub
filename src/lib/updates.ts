/**
 * Keeping every phone up to date without anyone reinstalling:
 *
 * 1. Silent updates (most changes): expo-updates downloads new app code in the
 *    background and switches to it the next time the app comes back to the
 *    foreground after a break. Nothing for the user to do.
 * 2. New-APK updates (rare, when native code changes): the app reads
 *    version.json from the website, downloads the new APK itself and opens
 *    Android's "Update" prompt — one tap.
 */
import * as Application from 'expo-application';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Updates from 'expo-updates';
import { AppState, Platform } from 'react-native';
import { SITE_URL } from './invite';
import { ui } from './ui';

type VersionInfo = { versionCode: number; versionName: string; url: string; notes?: string };

let pendingReload = false;
let lastBackground = 0;

/** Check + download silent updates; apply when the app resumes after >= 10 min away. */
export function startAutoUpdates(): () => void {
  if (__DEV__ || !Updates.isEnabled) return () => undefined;
  const check = async () => {
    try {
      const res = await Updates.checkForUpdateAsync();
      if (res.isAvailable) {
        const f = await Updates.fetchUpdateAsync();
        if (f.isNew) pendingReload = true;
      }
    } catch {
      // offline or server unreachable: try again later
    }
  };
  check();
  checkForNewApk().catch(() => undefined);
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'background') lastBackground = Date.now();
    if (s !== 'active') return;
    if (pendingReload && Date.now() - lastBackground > 10 * 60 * 1000) {
      Updates.reloadAsync().catch(() => undefined);
      return;
    }
    check();
    checkForNewApk().catch(() => undefined);
  });
  return () => sub.remove();
}

let apkPrompted = false;

export async function checkForNewApk(manual = false): Promise<void> {
  if (Platform.OS !== 'android') return;
  let info: VersionInfo;
  try {
    const res = await fetch(`${SITE_URL}/version.json?t=${Date.now()}`);
    if (!res.ok) throw new Error(String(res.status));
    info = (await res.json()) as VersionInfo;
  } catch {
    if (manual) ui.error('Could not check for updates', 'Check your internet connection and try again.');
    return;
  }
  const installed = Number(Application.nativeBuildVersion ?? 0);
  if (!(info.versionCode > installed)) {
    if (manual) {
      // also pull any silent update right now
      try {
        const r = await Updates.checkForUpdateAsync();
        if (r.isAvailable) {
          await Updates.fetchUpdateAsync();
          const now = await ui.confirm({
            title: 'Update ready',
            message: 'Family Hub will restart to finish updating.',
            confirmLabel: 'Restart now',
            cancelLabel: 'Later',
            icon: 'cloud-download',
          });
          if (now) Updates.reloadAsync().catch(() => undefined);
          return;
        }
      } catch {
        // ignore
      }
      ui.toast(`You’re up to date · Family Hub ${Application.nativeApplicationVersion ?? ''}`);
    }
    return;
  }
  if (apkPrompted && !manual) return;
  apkPrompted = true;
  const go = await ui.confirm({
    title: 'Update available',
    message: `Family Hub ${info.versionName} is ready.${info.notes ? `\n\n${info.notes}` : ''}`,
    confirmLabel: 'Update',
    cancelLabel: 'Later',
    icon: 'cloud-download',
  });
  if (go) installApk(info.url);
}

async function installApk(url: string) {
  try {
    const dest = `${FileSystem.cacheDirectory}family-hub-update.apk`;
    await FileSystem.deleteAsync(dest, { idempotent: true });
    const { uri, status } = await FileSystem.downloadAsync(url, dest);
    if (status !== 200) throw new Error(`Download failed (${status})`);
    const contentUri = await FileSystem.getContentUriAsync(uri);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      type: 'application/vnd.android.package-archive',
    });
  } catch (e) {
    ui.error('Update failed', `${e instanceof Error ? e.message : e}. You can also download it from ${SITE_URL}`);
  }
}
