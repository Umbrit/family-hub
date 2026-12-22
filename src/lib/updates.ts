/**
 * Keeping every phone up to date without anyone reinstalling:
 *
 * 1. Silent updates (most changes): expo-updates downloads new app code in the
 *    background. It switches over by itself when you open the app (or come
 *    back to it after a little while), before you've started doing anything.
 *    If an update finishes downloading while you're using the app, a popup
 *    offers "Update now" — one tap, back in a second.
 * 2. New-APK updates (rare, when native code changes): the app reads
 *    version.json from the website, downloads the new APK itself and opens
 *    Android's "Update" prompt — one tap.
 */
import * as Application from 'expo-application';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Updates from 'expo-updates';
import { AppState, Platform } from 'react-native';
import { SITE_URL } from './site';
import { ui } from './ui';

type VersionInfo = { versionCode: number; versionName: string; url: string; notes?: string };

/** a newer version is downloaded and waiting */
let ready = false;
let checking: Promise<boolean> | null = null;
let offered = false;
let lastBackground = 0;
/** how long after opening the app we may still switch without asking */
const FRESH_MS = 20_000;
/** away at least this long → switch straight away on return */
const AWAY_MS = 30_000;

/** restart into the downloaded version (brand-coloured screen for a moment) */
export function applyUpdate() {
  Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: '#4F46E5', fade: true, spinner: { enabled: true, color: '#ffffff' } } }).catch(() =>
    Updates.reloadAsync().catch(() => undefined),
  );
}

/** check the server and download anything new; resolves true when an update is waiting */
function fetchUpdate(): Promise<boolean> {
  if (ready) return Promise.resolve(true);
  checking ??= (async () => {
    try {
      const r = await Updates.checkForUpdateAsync();
      if (!r.isAvailable) return false;
      const f = await Updates.fetchUpdateAsync();
      ready = f.isNew;
      return ready;
    } catch {
      return false; // offline or server unreachable: try again next time
    } finally {
      checking = null;
    }
  })();
  return checking;
}

async function offerUpdate() {
  if (offered) return;
  offered = true;
  const now = await ui.confirm({
    title: 'Update ready',
    message: 'A newer version of Family Hub is ready. It only takes a second.',
    confirmLabel: 'Update now',
    cancelLabel: 'Later',
    icon: 'cloud-download',
  });
  if (now) applyUpdate();
  // "Later": it switches over by itself next time you come back to the app
}

/** Look for updates when the app opens / comes back, and get them onto the phone. */
export function startAutoUpdates(): () => void {
  if (__DEV__ || !Updates.isEnabled) return () => undefined;
  const look = async (openedAt: number) => {
    if (!(await fetchUpdate()) || AppState.currentState !== 'active') return;
    // just opened: nothing in progress yet, so switch straight away; otherwise ask
    if (Date.now() - openedAt < FRESH_MS) applyUpdate();
    else offerUpdate();
  };
  look(Date.now());
  checkForNewApk().catch(() => undefined);
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'background') lastBackground = Date.now();
    if (s !== 'active') return;
    if (ready) {
      if (Date.now() - lastBackground >= AWAY_MS) applyUpdate();
      else offerUpdate();
      return;
    }
    look(Date.now());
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
      if (Updates.isEnabled && (await fetchUpdate())) {
        offered = false;
        return offerUpdate();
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
