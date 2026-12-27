/**
 * Android's background location engine.
 *
 * expo-location's classic background task hands every fix to Android as a separate system job.
 * Since Android 16 those jobs use up a time allowance even while the "Location on" service is
 * running, and once it is spent nothing is delivered until the app is opened. It also can't say
 * whether the service really started.
 *
 * The newer engine (already inside the installed app) avoids both: its service reports when it
 * is truly running, and while it is, a watcher passes fixes straight to us with no jobs.
 * (Its own LocationUpdatesHandle task can't be used: the release build of the installed app
 * stripped the code it needs. Verified on Android 16 with the shipped APK.)
 */
import type * as Next from 'expo-location/next';
import { Platform } from 'react-native';
import type { Point } from './uploadQueue';

let cached: typeof Next | null | undefined;
/** null when this phone's installed app doesn't have the engine */
export function engine(): typeof Next | null {
  if (cached !== undefined) return cached;
  if (Platform.OS !== 'android') return (cached = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const m = require('expo-location/next') as typeof Next;
    cached = typeof m?.Location?.ensureBackgroundSessionStarted === 'function' ? m : null;
  } catch {
    cached = null;
  }
  return cached;
}

export function positionToPoint(p: Next.Position): Point {
  return {
    lat: p.coordinates.latitude,
    lng: p.coordinates.longitude,
    accuracy: p.horizontalAccuracy ?? null,
    speed: p.speed != null && p.speed >= 0 ? p.speed : null,
    heading: p.heading != null && p.heading >= 0 ? p.heading : null,
    alt: p.altitude ?? null,
    t: p.timestamp,
  };
}

/** Is the background service really running (not just asked for)? */
export function sessionRunning(): boolean {
  try {
    return engine()?.Location.getBackgroundSessionStatus().state === 'PROMOTED';
  } catch {
    return false;
  }
}

export type WatchOptions = { saver: boolean; intervalMs: number; onPoint: (p: Point) => void; log: (line: string) => void };
let watcher: Next.PositionWatchHandle | null = null;
let watcherSaver = false;

function stopWatcher() {
  try {
    watcher?.dispose();
  } catch {
    // already gone
  }
  watcher = null;
}

/** (Re)subscribe to fixes. Works in the background too, as long as the service is running. */
export function startWatcher(opts: WatchOptions): void {
  const m = engine();
  if (!m) return;
  stopWatcher();
  const w = new m.PositionWatchHandle(opts.saver ? m.LocationProfile.DEFAULT : m.LocationProfile.OTHER_NAVIGATION);
  w.withInterval(opts.intervalMs / 1000).restart();
  w.addListener(
    (p) => opts.onPoint(positionToPoint(p)),
    (e) => opts.log(`watch error ${e.code} ${e.message}`),
  );
  watcher = w;
  watcherSaver = opts.saver;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Start the service and the watcher. Safe to call again and again: a healthy service is left
 * running. Only possible while the app is on screen. Throws if the service didn't start.
 */
export async function startEngine(opts: WatchOptions & { /** no fix lately: replace the watcher even if it looks subscribed */ quiet: boolean }): Promise<void> {
  const m = engine();
  if (!m) throw new Error('engine not available');
  let lastError: unknown;
  for (let attempt = 0; attempt < 4 && !sessionRunning(); attempt++) {
    // right after opening, or while an old service is still stopping, the first try can be refused
    if (attempt) await wait(1000);
    try {
      await m.Location.ensureBackgroundSessionStarted({ notificationTitle: 'Family Hub', notificationBody: 'Location on', stopOnTaskRemoved: false });
    } catch (e) {
      lastError = e;
    }
  }
  if (!sessionRunning()) throw lastError ?? new Error('service did not start');

  let subscribed = false;
  try {
    subscribed = !!watcher?.status().isSubscribed;
  } catch {
    subscribed = false;
  }
  if (!subscribed || opts.quiet || watcherSaver !== opts.saver) startWatcher(opts);
}

export async function stopEngine(): Promise<void> {
  stopWatcher();
  const m = engine();
  if (!m) return;
  await m.Location.stopBackgroundSession().catch(() => undefined);
}
