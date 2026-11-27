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
import { supabase } from './supabase';

export const LOCATION_TASK = 'family-hub-location';
const QUEUE_KEY = 'fh.locationQueue.v1';
const SAVER_KEY = 'fh.batterySaver';
const MAX_QUEUE = 2000;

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
export async function reportPoints(points: Point[]): Promise<void> {
  const queued = await readQueue();
  const all = [...queued, ...points].sort((a, b) => a.t - b.t).slice(-MAX_QUEUE);
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(all));
  if (uploading) return uploading;
  uploading = flushQueue().finally(() => {
    uploading = null;
  });
  return uploading;
}

async function flushQueue(): Promise<void> {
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
    const latest = await readQueue();
    const sentMax = batch[batch.length - 1].t;
    pending = latest.filter((p) => p.t > sentMax);
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(pending));
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  try {
    await reportPoints(data.locations.map(toPoint));
  } catch {
    // never throw from a background task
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
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: saver ? Location.Accuracy.Balanced : Location.Accuracy.High,
    distanceInterval: saver ? 100 : 30,
    timeInterval: saver ? 60_000 : 15_000,
    deferredUpdatesInterval: saver ? 120_000 : 0,
    deferredUpdatesDistance: saver ? 200 : 0,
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
