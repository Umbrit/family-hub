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
import { deliverLocalNotifications } from './localAlerts';
import { ensureServerConfig, supabase } from './supabase';

export const LOCATION_TASK = 'family-hub-location';
const QUEUE_KEY = 'fh.locationQueue.v1';
const SAVER_KEY = 'fh.batterySaver';
const MAX_QUEUE = 2000;
const LAST_KEPT_KEY = 'fh.lastKept.v1';
// While stationary, upload a heartbeat this often (Android wakes us every 30 s
// so alerts can be delivered without Firebase; we don't need every fix).
const HEARTBEAT_MS = 4 * 60 * 1000;
const MIN_MOVE_M = 20;

type Point = { lat: number; lng: number; accuracy: number | null; speed: number | null; heading: number | null; t: number };

function toPoint(l: Location.LocationObject): Point {
  return {
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracy: l.coords.accuracy ?? null,
    speed: l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : null,
    heading: l.coords.heading != null && l.coords.heading >= 0 ? l.coords.heading : null,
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
  uploading = flushQueue().finally(() => {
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
  if (!(await ensureServerConfig())) return;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  let pending = await readQueue();
  while (pending.length > 0) {
    const batch = pending.slice(0, 400);
    const power = await powerInfo();
    const { error } = await supabase.rpc('report_locations', {
      p_points: batch,
      p_battery: power.level,
      p_charging: power.charging,
    });
    if (error) return; // keep queued; retried with the next location update
    const sentMax = batch[batch.length - 1].t;
    pending = await withQueueLock(async () => {
      const rest = (await readQueue()).filter((p) => p.t > sentMax);
      await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(rest));
      return rest;
    });
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  try {
    const pts = await thin(data.locations.map(toPoint));
    if (pts.length) await reportPoints(pts);
  } catch {
    // never throw from a background task
  }
  try {
    await deliverLocalNotifications();
  } catch {
    // ignore
  }
});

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

/** Start (or restart with new settings) continuous background sharing. */
export async function startSharing(restart = false): Promise<boolean> {
  const state = await getPermissionState();
  if (state === 'denied' || state === 'undetermined') return false;
  if (Platform.OS === 'web') return false;

  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
  if (started && !restart) return true;
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);

  const saver = await isBatterySaver();
  const android = Platform.OS === 'android';
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: saver ? Location.Accuracy.Balanced : Location.Accuracy.High,
    // Android: time-based wake-ups (also used to deliver alerts without Firebase);
    // stationary fixes are thinned before upload. iOS: distance-based.
    distanceInterval: android ? 0 : saver ? 100 : 30,
    timeInterval: saver ? 90_000 : 30_000,
    deferredUpdatesInterval: android ? 0 : saver ? 120_000 : 0,
    deferredUpdatesDistance: android ? 0 : saver ? 200 : 0,
    activityType: Location.ActivityType.Other,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: false,
    foregroundService: {
      notificationTitle: 'Family Hub',
      notificationBody: 'Sharing your location with your family',
      notificationColor: '#4F46E5',
      killServiceOnDestroy: false,
    },
  });
  return true;
}

export async function stopSharing(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
}

/** One immediate fix (used on app open, pull-to-refresh, SOS and check-in). */
export async function getAndReportNow(): Promise<Location.LocationObject | null> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted') return null;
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
