/**
 * Background location sharing.
 *
 * Android: a native service does all of it (nativeSharing.ts, modules/family-location); this file
 * switches it on and off. iPhone: expo-location's background task, defined at module scope (required
 * by expo-task-manager), so this file is imported first thing in the root layout.
 *
 * Points sent from here go through the upload queue (uploadQueue.ts): saved first, sent in small
 * batches with deadlines, retried whatever happens.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { deviceId, isStandby, markFromServer } from './device';
import { deliverLocalNotifications } from './localAlerts';
import { forgetNative, native, startNative } from './nativeSharing';
import { ensureServerConfig, supabase } from './supabase';
import { createUploader, distanceM, QUEUE_KEY, type Health, type Point, type SendResult } from './uploadQueue';

export const LOCATION_TASK = 'family-hub-location';
/** background tasks older Android versions of the app used; switched off when the new service starts */
const OLD_ANDROID_TASKS = ['family-hub-location-net', LOCATION_TASK];
const DIAG_KEY = 'fh.bgDiag.v1';

/** short trail of what the background task did, sent to the developer on the next app open */
export async function diag(line: string) {
  try {
    const raw = await AsyncStorage.getItem(DIAG_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    list.push(`${new Date().toISOString().slice(5, 19)} ${line}`);
    await AsyncStorage.setItem(DIAG_KEY, JSON.stringify(list.slice(-40)));
  } catch {
    // diagnostics must never break sharing
  }
}
const DIAG_SENT_KEY = 'fh.bgDiagSent.v1';
/** The trail to send: only when something went wrong, or at most every 12 hours as a health sample. */
export async function takeDiag(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(DIAG_KEY);
    const lines = raw ? (JSON.parse(raw) as string[]) : [];
    if (lines.length === 0) return [];
    const trouble = lines.some((l) => /fail|error|timeout|timed out|stuck|skipped|threw|no session|no server/i.test(l));
    const sentAt = Number((await AsyncStorage.getItem(DIAG_SENT_KEY)) ?? 0);
    if (!trouble && Date.now() - sentAt < 12 * 3600_000) return [];
    await AsyncStorage.removeItem(DIAG_KEY);
    await AsyncStorage.setItem(DIAG_SENT_KEY, String(Date.now()));
    return lines;
  } catch {
    return [];
  }
}

/** Never wait longer than `ms` for something that talks to the network or the OS. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

const SAVER_KEY = 'fh.batterySaver';
const LAST_KEPT_KEY = 'fh.lastKept.v1';
// when uploads started failing (no signal / airplane mode): extra evidence of a flight
const OFFLINE_KEY = 'fh.offlineSince.v1';
// While stationary, upload a heartbeat this often.
const HEARTBEAT_MS = 4 * 60 * 1000;
const MIN_MOVE_M = 20;

function toPoint(l: Location.LocationObject): Point {
  return {
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracy: l.coords.accuracy ?? null,
    speed: l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : null,
    heading: l.coords.heading != null && l.coords.heading >= 0 ? l.coords.heading : null,
    alt: l.coords.altitude ?? null,
    t: l.timestamp,
  };
}

async function powerInfo(): Promise<{ level: number | null; charging: boolean | null }> {
  try {
    const s = await withTimeout(Battery.getPowerStateAsync(), 5000, 'battery');
    const level = s.batteryLevel >= 0 ? s.batteryLevel : null;
    const charging = s.batteryState === Battery.BatteryState.CHARGING || s.batteryState === Battery.BatteryState.FULL;
    return { level, charging };
  } catch {
    return { level: null, charging: null };
  }
}

/** one batch to the server; the queue decides what to do with the answer */
async function sendBatch(batch: Point[]): Promise<SendResult> {
  if (!(await withTimeout(ensureServerConfig(), 8000, 'config'))) return { ok: false, permanent: false, message: 'no server config' };
  const { data } = await withTimeout(supabase.auth.getSession(), 15_000, 'session');
  if (!data.session) return { ok: false, permanent: false, message: 'no session' };
  const power = await powerInfo();
  const offlineSince = (await AsyncStorage.getItem(OFFLINE_KEY).catch(() => null)) ?? null;
  const { data: res, error } = await supabase.rpc('report_locations', {
    p_points: batch,
    p_battery: power.level,
    p_charging: power.charging,
    p_device: await deviceId(),
    p_offline_since: offlineSince,
  });
  if (error) {
    if (!offlineSince) await AsyncStorage.setItem(OFFLINE_KEY, new Date().toISOString()).catch(() => undefined);
    const code = String((error as { code?: string }).code ?? '');
    // 22xxx / 23xxx: the server refuses this data itself. Everything else (network, timeouts,
    // auth, server busy) is temporary.
    return { ok: false, permanent: /^2[23]/.test(code), message: `${code} ${error.message ?? 'error'}`.trim() };
  }
  await AsyncStorage.removeItem(OFFLINE_KEY).catch(() => undefined);
  const r = res as { device?: string; accepted?: number; skipped?: number } | null;
  if (r?.skipped) await diag(`upload: server skipped ${r.skipped} point(s)`);
  return { ok: true, device: r?.device };
}

const uploader = createUploader({
  storage: AsyncStorage,
  send: sendBatch,
  log: (line) => void diag(line),
  onInactive: (state) => {
    // another phone on this account is the active one: this one goes quiet
    markFromServer(state);
    stopSharing().catch(() => undefined);
  },
});

/** Save points and try to send everything waiting. Never waits longer than ~35 s. */
export function reportPoints(points: Point[]): Promise<void> {
  return uploader.report(points);
}

/** Retry sending whatever is waiting (replaces an upload that stopped answering). */
export function flushNow(): Promise<void> {
  return uploader.flush();
}

export type SharingHealth = Health & { serviceRunning: boolean; checkedAt: number };
export async function getSharingHealth(): Promise<SharingHealth> {
  const h = await uploader.health();
  if (native) {
    const n = await native.status();
    return {
      lastOk: n.lastOk ? new Date(n.lastOk).toISOString() : h.lastOk,
      lastError: n.lastError,
      queued: n.queued,
      running: n.running,
      serviceRunning: n.enabled && n.running,
      checkedAt: Date.now(),
    };
  }
  const serviceRunning = await legacyStarted();
  return { ...h, serviceRunning, checkedAt: Date.now() };
}

/** Drop fixes that add nothing (phone sitting still), keep moves + periodic heartbeat. */
async function thin(points: Point[]): Promise<Point[]> {
  let last: Point | null = null;
  try {
    const raw = await AsyncStorage.getItem(LAST_KEPT_KEY);
    last = raw ? (JSON.parse(raw) as Point) : null;
  } catch {
    last = null;
  }
  const kept: Point[] = [];
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const moved = last ? distanceM(last, p) : Infinity;
    if (!last || moved >= MIN_MOVE_M || (p.speed ?? 0) >= 2 || p.t - last.t >= HEARTBEAT_MS) {
      kept.push(p);
      last = p;
    }
  }
  if (last) await AsyncStorage.setItem(LAST_KEPT_KEY, JSON.stringify(last));
  return kept;
}

// ---------- how often to ask for a fix ----------
// One steady rhythm for the background service. (Switching rhythm from the
// background meant stopping and starting the foreground service, which Android
// 12+ refuses to start from the background. That silently ended location sharing
// until the app was opened again.) Stationary fixes are thinned before upload,
// so a still phone costs little; while the app is open, startLiveWatch is fast.
const BACKGROUND_MS = 10_000;

// Someone in the family has the app open: send every fix (even standing still) so
// their map is live. They announce it with set_watching; each phone checks about
// every 15 s, so it picks up within seconds of someone opening the app.
let lastWatchCheck = 0;
let watched = false;
async function checkWatching(): Promise<void> {
  if (Date.now() - lastWatchCheck < 15_000) return;
  lastWatchCheck = Date.now();
  try {
    const { data, error } = await withTimeout(Promise.resolve(supabase.rpc('circle_watched')), 10_000, 'watch check');
    if (!error) watched = data === true;
  } catch {
    // keep the last answer
  }
}

let ticks = 0;
async function handlePoints(points: Point[], source: 'task'): Promise<void> {
  try {
    await withTimeout(checkWatching(), 4000, 'watch check').catch(() => undefined);
    const live = watched;
    const pts = live ? points : await thin(points);
    // a line in the trail about once a minute is enough to see the service is alive
    if (ticks++ % 6 === 0) await diag(`${source}: alive, ${points.length} fix acc ${Math.round(points[points.length - 1].accuracy ?? -1)}, kept ${pts.length}${live ? ' (live)' : ''}`);
    if (pts.length) await reportPoints(pts);
  } catch (e) {
    await diag(`${source}: failed ${e instanceof Error ? e.message : e}`);
  }
  try {
    await deliverLocalNotifications();
  } catch {
    // ignore
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) {
    await diag(`task: ${error ? `error ${String((error as { message?: string }).message ?? error)}` : 'empty'}`);
    return;
  }
  // the task must always hand control back: never let a slow network hold it
  await withTimeout(handlePoints(data.locations.map(toPoint), 'task'), 50_000, 'location task').catch((e) => diag(`task: ${e instanceof Error ? e.message : e}`));
});

async function legacyStarted(): Promise<boolean> {
  return Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
}

/**
 * While the app is open: report your own position about every second (so the
 * family sees you move smoothly) and tell the server someone is watching, which
 * makes the other phones report faster too. Returns a stop function.
 */
export function startLiveWatch(): () => void {
  if (Platform.OS === 'web') return () => undefined;
  let sub: Location.LocationSubscription | null = null;
  let stopped = false;
  let lastSent: Point | null = null;
  const ping = () => {
    // Android: the service speeds up by itself while the app says it's open
    native?.setOpen(true).catch(() => undefined);
    Promise.resolve(supabase.rpc('set_watching')).then(() => undefined, () => undefined);
  };
  ping();
  const timer = setInterval(ping, 20_000);
  if (native) {
    return () => {
      clearInterval(timer);
      native?.setOpen(false).catch(() => undefined);
    };
  }
  Promise.all([Location.getForegroundPermissionsAsync(), isStandby()])
    .then(async ([p, standby]) => {
      if (p.status !== 'granted' || stopped || standby) return;
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 }, (loc) => {
        const pt = toPoint(loc);
        // standing still: a heartbeat every 15 s is plenty
        if (lastSent && distanceM(lastSent, pt) < 3 && (pt.speed ?? 0) < 0.5 && pt.t - lastSent.t < 15_000) return;
        lastSent = pt;
        reportPoints([pt]).catch(() => undefined);
      });
      if (stopped) sub.remove();
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    clearInterval(timer);
    sub?.remove();
  };
}

export async function isBatterySaver(): Promise<boolean> {
  return (await AsyncStorage.getItem(SAVER_KEY)) === '1';
}

export async function setBatterySaver(on: boolean): Promise<void> {
  await AsyncStorage.setItem(SAVER_KEY, on ? '1' : '0');
  if (native ? (await native.status()).enabled : await legacyStarted()) {
    await startSharing(true);
  }
}

export type PermissionState = 'granted' | 'foreground-only' | 'denied' | 'undetermined';

export async function getPermissionState(): Promise<PermissionState> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status === 'undetermined') return 'undetermined';
  if (fg.status !== 'granted') return 'denied';
  const bg = await Location.getBackgroundPermissionsAsync();
  return bg.status === 'granted' ? 'granted' : 'foreground-only';
}

export async function requestPermissions(): Promise<PermissionState> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'denied';
  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.status === 'granted' ? 'granted' : 'foreground-only';
}

let lastRefresh = 0;
/**
 * Call when the app is in the foreground: Android only lets the background service (the
 * "Location on" notification) start while the app is visible. A service that is confirmed
 * running is left alone (checked at most every 3 minutes).
 */
export async function refreshSharing(force = false): Promise<boolean> {
  if (!force && Date.now() - lastRefresh < 3 * 60_000 && !native) return true;
  lastRefresh = Date.now();
  return startSharing(true);
}

/** Start (or restart with new settings) continuous background sharing. */
export function startSharing(restart = false): Promise<boolean> {
  // One at a time. Opening the app asks twice at once, and overlapping stop/start pairs let the
  // first one's late callback stop the service the second had just started.
  const run = starting.then(() => startNow(restart));
  // a start the phone never answers must not block the ones after it
  starting = withTimeout(run, 40_000, 'start').then(
    () => undefined,
    () => undefined,
  );
  return run;
}
let starting: Promise<void> = Promise.resolve();

async function startNow(restart: boolean): Promise<boolean> {
  const state = await getPermissionState();
  if (state === 'denied' || state === 'undetermined') return false;
  if (Platform.OS === 'web') return false;
  if (await isStandby()) {
    await stopNow().catch(() => undefined);
    return false;
  }

  if (native) {
    await startNative(await isBatterySaver());
    // the tasks from before the native service existed
    for (const name of OLD_ANDROID_TASKS) {
      if (await Location.hasStartedLocationUpdatesAsync(name).catch(() => false)) await Location.stopLocationUpdatesAsync(name).catch(() => undefined);
    }
    return true;
  }
  const started = await legacyStarted();
  if (started && !restart) return true;
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);

  const saver = await isBatterySaver();
  const android = Platform.OS === 'android';
  await diag(`start: perm=${state} saver=${saver}`);
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: saver ? Location.Accuracy.Balanced : Location.Accuracy.High,
    // Android: time-based wake-ups (also used to deliver alerts without Firebase);
    // stationary fixes are thinned before upload. iOS: distance-based.
    distanceInterval: android ? 0 : saver ? 100 : 15,
    timeInterval: saver ? 60_000 : BACKGROUND_MS,
    deferredUpdatesInterval: android ? 0 : saver ? 120_000 : 0,
    deferredUpdatesDistance: android ? 0 : saver ? 200 : 0,
    activityType: Location.ActivityType.Other,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: false,
    foregroundService: {
      notificationTitle: 'Family Hub',
      notificationBody: 'Location on',
      notificationColor: '#4F46E5',
      killServiceOnDestroy: false,
    },
  }).catch(async (e) => {
    await diag(`start FAILED: ${e instanceof Error ? e.message : e}`);
    throw e;
  });
  await diag(`start ok: running=${await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)}`);
  return true;
}

export function stopSharing(): Promise<void> {
  const run = starting.then(stopNow); // after any start still in progress, so "off" always wins
  starting = withTimeout(run, 20_000, 'stop').catch(() => undefined);
  return run;
}

async function stopNow(): Promise<void> {
  await native?.stop('app');
  for (const name of OLD_ANDROID_TASKS) {
    if (await Location.hasStartedLocationUpdatesAsync(name).catch(() => false)) await Location.stopLocationUpdatesAsync(name);
  }
}

/** One immediate fix (used on app open, pull-to-refresh, SOS and check-in). */
export async function getAndReportNow(): Promise<Location.LocationObject | null> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted' || (await isStandby())) return null;
  try {
    // no GPS signal can't hold this up: fall back to the last known spot after 12 s
    const loc = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 12_000, 'GPS fix');
    await reportPoints([toPoint(loc)]);
    return loc;
  } catch {
    const last = await Location.getLastKnownPositionAsync().catch(() => null);
    if (last) await reportPoints([toPoint(last)]).catch(() => undefined);
    return last;
  }
}

/**
 * Called whenever the app comes to the front: gets sharing back on its feet no matter what state
 * it was in. Restarts anything stuck, re-registers the background service if it isn't running,
 * and re-sends anything waiting.
 */
export async function healSharing(): Promise<void> {
  const state = await getPermissionState().catch(() => 'denied' as PermissionState);
  if (state === 'denied' || state === 'undetermined' || (await isStandby())) return;
  const h = await getSharingHealth();
  const quiet = !h.lastOk || Date.now() - new Date(h.lastOk).getTime() > 5 * 60_000;
  if (!h.serviceRunning || quiet) await refreshSharing().catch(() => undefined);
  await native?.sync().catch(() => undefined);
  await flushNow();
}

/** Android: may this app run in the background without limits? (null = doesn't apply) */
export async function getUnrestricted(): Promise<boolean | null> {
  return native ? (await native.status()).unrestricted : null;
}
/** Android's own one-tap question; resolves as soon as it is shown */
export async function askUnrestricted(): Promise<void> {
  await native?.askUnrestricted();
}

const ASKED_KEY = 'fh.askedUnrestricted.v1';
/**
 * Phones set up before this mattered: ask once a week until background running is allowed.
 * `explain` says why first and returns false if the person says not now.
 */
export async function offerUnrestricted(explain: () => Promise<boolean>): Promise<void> {
  if ((await getUnrestricted().catch(() => null)) !== false) return;
  if (Date.now() - Number((await AsyncStorage.getItem(ASKED_KEY)) ?? 0) < 7 * 24 * 3600_000) return;
  await AsyncStorage.setItem(ASKED_KEY, String(Date.now()));
  if (await explain()) await askUnrestricted();
}

export async function clearQueue(): Promise<void> {
  await forgetNative().catch(() => undefined);
  await uploader.clear();
  await AsyncStorage.removeItem(QUEUE_KEY).catch(() => undefined);
}
