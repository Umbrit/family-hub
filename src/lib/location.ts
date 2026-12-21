/**
 * Background location sharing.
 *
 * The task is defined at module scope (required by expo-task-manager) and this
 * file is imported first thing in the root layout, so it is registered even
 * when the OS relaunches the app headlessly to deliver locations.
 *
 * Points are uploaded in batches to the `report_locations` RPC. If the network
 * is down they are queued in AsyncStorage and sent with the next batch, so no
 * arrivals/departures are lost in tunnels or dead zones.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { deviceId, isStandby, markFromServer } from './device';
import { deliverLocalNotifications } from './localAlerts';
import { ensureServerConfig, supabase } from './supabase';

export const LOCATION_TASK = 'family-hub-location';
const DIAG_KEY = 'fh.bgDiag.v1';

/** short trail of what the background task did, sent to the developer on the next app open */
export async function diag(line: string) {
  try {
    const raw = await AsyncStorage.getItem(DIAG_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    list.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
    await AsyncStorage.setItem(DIAG_KEY, JSON.stringify(list.slice(-40)));
  } catch {
    // diagnostics must never break sharing
  }
}
export async function takeDiag(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(DIAG_KEY);
    await AsyncStorage.removeItem(DIAG_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}
const QUEUE_KEY = 'fh.locationQueue.v1';
const SAVER_KEY = 'fh.batterySaver';
const MAX_QUEUE = 2000;
const LAST_KEPT_KEY = 'fh.lastKept.v1';
// when uploads started failing (no signal / airplane mode): extra evidence of a flight
const OFFLINE_KEY = 'fh.offlineSince.v1';
// While stationary, upload a heartbeat this often (Android wakes us every 30 s
// so alerts can be delivered without Firebase; we don't need every fix).
const HEARTBEAT_MS = 4 * 60 * 1000;
const MIN_MOVE_M = 20;

type Point = { lat: number; lng: number; accuracy: number | null; speed: number | null; heading: number | null; alt?: number | null; t: number };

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

async function readQueue(): Promise<Point[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as Point[]) : [];
  } catch {
    return [];
  }
}

async function powerInfo(): Promise<{ level: number | null; charging: boolean | null }> {
  try {
    const s = await Battery.getPowerStateAsync();
    const level = s.batteryLevel >= 0 ? s.batteryLevel : null;
    const charging = s.batteryState === Battery.BatteryState.CHARGING || s.batteryState === Battery.BatteryState.FULL;
    return { level, charging };
  } catch {
    return { level: null, charging: null };
  }
}

let uploading: Promise<void> | null = null;

/** Queue points and try to upload everything pending. Safe to call concurrently. */
let queueLock: Promise<unknown> = Promise.resolve();
/** Run queue read-modify-write steps one at a time so concurrent batches never drop points. */
function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queueLock.then(fn, fn);
  queueLock = run.catch(() => undefined);
  return run;
}

export async function reportPoints(points: Point[]): Promise<void> {
  await withQueueLock(async () => {
    const queued = await readQueue();
    const all = [...queued, ...points].sort((a, b) => a.t - b.t).slice(-MAX_QUEUE);
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(all));
  });
  if (uploading) return uploading;
  uploading = flushQueue()
    .catch(async (e) => {
      await diag(`upload: threw ${e instanceof Error ? e.message : e}`);
    })
    .finally(() => {
    uploading = null;
  });
  return uploading;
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
    const moved = last ? metres(last, p) : Infinity;
    if (!last || moved >= MIN_MOVE_M || (p.speed ?? 0) >= 2 || p.t - last.t >= HEARTBEAT_MS) {
      kept.push(p);
      last = p;
    }
  }
  if (last) await AsyncStorage.setItem(LAST_KEPT_KEY, JSON.stringify(last));
  return kept;
}

function metres(a: Point, b: Point): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

async function flushQueue(): Promise<void> {
  if (!(await ensureServerConfig())) return void (await diag('upload: no server config'));
  const { data } = await supabase.auth.getSession();
  if (!data.session) return void (await diag('upload: no session'));
  let pending = await readQueue();
  while (pending.length > 0) {
    const batch = pending.slice(0, 400);
    const power = await powerInfo();
    const { data: res, error } = await supabase.rpc('report_locations', {
      p_points: batch,
      p_battery: power.level,
      p_charging: power.charging,
      p_device: await deviceId(),
      p_offline_since: (await AsyncStorage.getItem(OFFLINE_KEY).catch(() => null)) ?? null,
    });
    if (error) {
      await diag(`upload: error ${error.message ?? error.code ?? 'unknown'} (${batch.length} pts)`);
      // keep queued; retried with the next location update
      if (!(await AsyncStorage.getItem(OFFLINE_KEY).catch(() => null))) await AsyncStorage.setItem(OFFLINE_KEY, new Date().toISOString()).catch(() => undefined);
      return;
    }
    await AsyncStorage.removeItem(OFFLINE_KEY).catch(() => undefined);
    await diag(`upload: ok ${batch.length} pts → ${JSON.stringify(res)}`);
    const dev = (res as { device?: string } | null)?.device;
    if (dev === 'standby' || dev === 'removed') {
      // another phone on this account is the active one: this one goes quiet
      await AsyncStorage.removeItem(QUEUE_KEY).catch(() => undefined);
      markFromServer(dev);
      await stopSharing().catch(() => undefined);
      return;
    }
    const sentMax = batch[batch.length - 1].t;
    pending = await withQueueLock(async () => {
      const rest = (await readQueue()).filter((p) => p.t > sentMax);
      await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(rest));
      return rest;
    });
  }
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
async function anyoneWatching(): Promise<boolean> {
  if (Date.now() - lastWatchCheck < 15_000) return watched;
  lastWatchCheck = Date.now();
  try {
    const { data, error } = await supabase.rpc('circle_watched');
    if (!error) watched = data === true;
  } catch {
    // keep the last answer
  }
  return watched;
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) {
    await diag(`task: ${error ? `error ${String((error as { message?: string }).message ?? error)}` : 'empty'}`);
    return;
  }
  await diag(`task: ${data.locations.length} fix(es) acc ${Math.round(data.locations[data.locations.length - 1].coords.accuracy ?? -1)}`);
  try {
    const live = await anyoneWatching();
    const pts = live ? data.locations.map(toPoint) : await thin(data.locations.map(toPoint));
    if (pts.length) await reportPoints(pts);
    await diag(`task: kept ${pts.length}${live ? ' (live)' : ''}`);
  } catch (e) {
    await diag(`task: failed ${e instanceof Error ? e.message : e}`);
  }
  try {
    await deliverLocalNotifications();
  } catch {
    // ignore
  }
});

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
  const ping = () => supabase.rpc('set_watching').then(() => undefined, () => undefined);
  ping();
  const timer = setInterval(ping, 20_000);
  Promise.all([Location.getForegroundPermissionsAsync(), isStandby()])
    .then(async ([p, standby]) => {
      if (p.status !== 'granted' || stopped || standby) return;
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 }, (loc) => {
        const pt = toPoint(loc);
        // standing still: a heartbeat every 15 s is plenty
        if (lastSent && metres(lastSent, pt) < 3 && (pt.speed ?? 0) < 0.5 && pt.t - lastSent.t < 15_000) return;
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
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) {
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
 * Call when the app is in the foreground. On Android the background service
 * (the "Location on" notification) can only be started while the app is visible,
 * and a location task that was registered without it quietly gets only a few
 * updates an hour. So every time the app is opened we re-register it here, which
 * guarantees the service is really running (at most every 3 minutes).
 */
export async function refreshSharing(force = false): Promise<boolean> {
  if (!force && Date.now() - lastRefresh < 3 * 60_000) return true;
  lastRefresh = Date.now();
  return startSharing(true);
}

/** Start (or restart with new settings) continuous background sharing. */
export async function startSharing(restart = false): Promise<boolean> {
  const state = await getPermissionState();
  if (state === 'denied' || state === 'undetermined') return false;
  if (Platform.OS === 'web') return false;
  if (await isStandby()) {
    await stopSharing().catch(() => undefined);
    return false;
  }

  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
  if (started && !restart) return true;
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);

  const saver = await isBatterySaver();
  const android = Platform.OS === 'android';
  await hideServiceNotification();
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

/**
 * Android needs a notification while it keeps location running in the
 * background. Make it the quietest kind: no sound, no status-bar icon, tucked
 * at the bottom of the shade.
 */
async function hideServiceNotification() {
  if (Platform.OS !== 'android') return;
  try {
    const Notifications = await import('expo-notifications');
    for (const id of ['com.familyhub.app', 'unversioned'].map((app) => `${app}:${LOCATION_TASK}`)) {
      await Notifications.setNotificationChannelAsync(id, {
        name: 'Location sharing',
        description: 'Keeps your location up to date for your family',
        importance: Notifications.AndroidImportance.MIN,
        showBadge: false,
        enableVibrate: false,
        sound: null,
      });
    }
  } catch {
    // best effort
  }
}

export async function stopSharing(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
}

/** One immediate fix (used on app open, pull-to-refresh, SOS and check-in). */
export async function getAndReportNow(): Promise<Location.LocationObject | null> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted' || (await isStandby())) return null;
  try {
    const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    await reportPoints([toPoint(loc)]);
    return loc;
  } catch {
    const last = await Location.getLastKnownPositionAsync();
    if (last) await reportPoints([toPoint(last)]).catch(() => undefined);
    return last;
  }
}

export async function clearQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY);
}
