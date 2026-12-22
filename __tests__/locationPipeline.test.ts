/**
 * The background location pipeline end to end (task callback → thinning → queue → upload),
 * with a fake server and fake OS. These are the failure modes that stopped phones from sharing.
 */
import type * as LocationTypes from 'expo-location';

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
const server = { rpc: jest.fn<ReturnType<Rpc>, Parameters<Rpc>>() };

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'x' } } }) },
    rpc: (name: string, args: Record<string, unknown>) => (globalThis as unknown as { __rpc: Rpc }).__rpc(name, args),
  },
  ensureServerConfig: () => Promise.resolve(true),
}));
jest.mock('@/lib/localAlerts', () => ({ deliverLocalNotifications: jest.fn(async () => undefined) }));
jest.mock('@/lib/device', () => ({ deviceId: async () => 'dev-1', isStandby: jest.fn(async () => false), markFromServer: jest.fn() }));

type LocationObject = LocationTypes.LocationObject;
const loc = (lat: number, lng: number, t: number, extra: Partial<LocationTypes.LocationObjectCoords> = {}): LocationObject =>
  ({ coords: { latitude: lat, longitude: lng, accuracy: 9, speed: 0, heading: -1, altitude: 60, altitudeAccuracy: 3, ...extra }, timestamp: t }) as LocationObject;

const reports = () => server.rpc.mock.calls.filter(([n]) => n === 'report_locations').map(([, a]) => a as { p_points: { t: number }[] });
const sentTimes = () => reports().flatMap((a) => a.p_points.map((p) => p.t));

let task: (arg: { data?: { locations: LocationObject[] }; error?: unknown }) => Promise<void>;
let mod: typeof import('@/lib/location');
let AsyncStorage: typeof import('@react-native-async-storage/async-storage').default;
let Location: typeof import('expo-location');

beforeEach(async () => {
  // a fresh copy of the app's modules for every test: no state leaks between them
  jest.resetModules();
  jest.useFakeTimers({ now: new Date('2026-12-22T12:00:00Z') });
  const as = require('@react-native-async-storage/async-storage');
  AsyncStorage = as.default ?? as;
  Location = require('expo-location');
  const TaskManager = require('expo-task-manager');
  mod = require('@/lib/location');
  task = (TaskManager.defineTask as jest.Mock).mock.calls.find((c: unknown[]) => c[0] === mod.LOCATION_TASK)![1];
  await AsyncStorage.clear();
  server.rpc.mockReset();
  (globalThis as unknown as { __rpc: Rpc }).__rpc = (n, a) => server.rpc(n, a);
  server.rpc.mockImplementation(async (name) => ({ data: name === 'report_locations' ? { device: 'active', accepted: 1 } : false, error: null }));
});
afterEach(() => jest.useRealTimers());

const HOME = { lat: 51.4664, lng: -0.9527 };

describe('background task', () => {
  test('the first fix is uploaded, then a phone sitting still is thinned to a heartbeat', async () => {
    const t0 = Date.now();
    await task({ data: { locations: [loc(HOME.lat, HOME.lng, t0)] } });
    expect(sentTimes()).toEqual([t0]);
    for (let i = 1; i <= 20; i++) await task({ data: { locations: [loc(HOME.lat, HOME.lng, t0 + i * 10_000)] } });
    expect(sentTimes()).toEqual([t0]); // 200 s still: nothing new to say
    await task({ data: { locations: [loc(HOME.lat, HOME.lng, t0 + 241_000)] } });
    expect(sentTimes()).toEqual([t0, t0 + 241_000]); // 4 min heartbeat
  });

  test('moving is uploaded straight away', async () => {
    const t0 = Date.now();
    await task({ data: { locations: [loc(HOME.lat, HOME.lng, t0)] } });
    await task({ data: { locations: [loc(HOME.lat + 0.001, HOME.lng, t0 + 10_000, { speed: 6 })] } });
    expect(sentTimes()).toEqual([t0, t0 + 10_000]);
  });

  test('a server that never answers cannot hold the task: it returns, the points stay queued, the next fix delivers them', async () => {
    const t0 = Date.now();
    let hang = true;
    server.rpc.mockImplementation((name) => (name === 'report_locations' && hang ? new Promise(() => undefined) : Promise.resolve({ data: { device: 'active' }, error: null })));
    const done = task({ data: { locations: [loc(HOME.lat, HOME.lng, t0)] } });
    await jest.advanceTimersByTimeAsync(36_000);
    await done; // returned (cap) instead of hanging forever
    expect(JSON.parse((await AsyncStorage.getItem('fh.locationQueue.v1')) ?? '[]')).toHaveLength(1);
    hang = false;
    await jest.advanceTimersByTimeAsync(60_000); // the hung attempt is past the watchdog
    await task({ data: { locations: [loc(HOME.lat + 0.001, HOME.lng, t0 + 100_000, { speed: 5 })] } });
    expect(sentTimes()).toContain(t0);
    expect(sentTimes()).toContain(t0 + 100_000);
    expect(JSON.parse((await AsyncStorage.getItem('fh.locationQueue.v1')) ?? '[]')).toHaveLength(0);
  });

  test('offline then back online: everything that was queued arrives, in order, exactly once', async () => {
    const t0 = Date.now();
    let online = false;
    const delivered: number[] = [];
    server.rpc.mockImplementation(async (name, args) => {
      if (name !== 'report_locations') return { data: { device: 'active' }, error: null };
      if (!online) return { data: null, error: { message: 'TypeError: Network request failed' } };
      delivered.push(...(args as { p_points: { t: number }[] }).p_points.map((p) => p.t));
      return { data: { device: 'active' }, error: null };
    });
    for (let i = 0; i < 5; i++) await task({ data: { locations: [loc(HOME.lat + i * 0.001, HOME.lng, t0 + i * 10_000, { speed: 5 })] } });
    expect(delivered).toEqual([]); // nothing got through, but nothing was lost either
    expect(JSON.parse((await AsyncStorage.getItem('fh.locationQueue.v1')) ?? '[]')).toHaveLength(5);
    online = true;
    await task({ data: { locations: [loc(HOME.lat + 0.01, HOME.lng, t0 + 60_000, { speed: 5 })] } });
    expect(delivered).toEqual([t0, t0 + 10_000, t0 + 20_000, t0 + 30_000, t0 + 40_000, t0 + 60_000]);
    expect(JSON.parse((await AsyncStorage.getItem('fh.locationQueue.v1')) ?? '[]')).toHaveLength(0);
  });

  test('a task event with no locations or an error is harmless', async () => {
    await task({ error: { message: 'boom' } });
    await task({ data: { locations: [] } });
    expect(server.rpc).not.toHaveBeenCalledWith('report_locations', expect.anything());
  });

  test('"someone is watching" makes a still phone send every fix', async () => {
    const t0 = Date.now();
    server.rpc.mockImplementation(async (name) => ({ data: name === 'circle_watched' ? true : { device: 'active' }, error: null }));
    for (let i = 0; i < 4; i++) await task({ data: { locations: [loc(HOME.lat, HOME.lng, t0 + i * 10_000)] } });
    expect(sentTimes()).toEqual([t0, t0 + 10_000, t0 + 20_000, t0 + 30_000]);
  });
});

describe('background service', () => {
  const grant = () => {
    (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
    (Location.getBackgroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
  };
  beforeEach(() => {
    grant();
    (Location.startLocationUpdatesAsync as jest.Mock).mockClear();
    (Location.stopLocationUpdatesAsync as jest.Mock).mockClear();
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(false);
  });

  test('starts with a foreground service and a steady 10 s rhythm', async () => {
    expect(await mod.startSharing()).toBe(true);
    const opts = (Location.startLocationUpdatesAsync as jest.Mock).mock.calls[0][1];
    expect(opts.timeInterval).toBe(10_000);
    expect(opts.foregroundService.notificationTitle).toBe('Family Hub');
    expect(opts.foregroundService.killServiceOnDestroy).toBe(false);
  });

  test('refreshSharing re-registers even when the task already looks started (repairs a service-less registration)', async () => {
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(true);
    await mod.refreshSharing(true);
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  test('without permission nothing is started', async () => {
    (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'denied' });
    expect(await mod.startSharing()).toBe(false);
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  test('a standby phone does not share', async () => {
    require('@/lib/device').isStandby.mockResolvedValue(true);
    expect(await mod.startSharing()).toBe(false);
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  test('healSharing starts a service that is not running and resends what is waiting', async () => {
    const t0 = Date.now();
    await AsyncStorage.setItem('fh.locationQueue.v1', JSON.stringify([{ lat: HOME.lat, lng: HOME.lng, accuracy: 9, speed: 0, heading: null, t: t0 }]));
    await mod.healSharing();
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(sentTimes()).toEqual([t0]);
  });

  test('healSharing leaves a healthy service alone', async () => {
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(true);
    await AsyncStorage.setItem('fh.lastUploadOk.v1', new Date().toISOString());
    await mod.healSharing();
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  test('healSharing restarts a service that has gone quiet for more than 5 minutes', async () => {
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(true);
    await AsyncStorage.setItem('fh.lastUploadOk.v1', new Date(Date.now() - 20 * 60_000).toISOString());
    await mod.healSharing();
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  test('getAndReportNow falls back to the last known spot when GPS never answers', async () => {
    const t0 = Date.now();
    (Location.getCurrentPositionAsync as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    (Location.getLastKnownPositionAsync as jest.Mock).mockResolvedValue(loc(HOME.lat, HOME.lng, t0 - 60_000));
    const p = mod.getAndReportNow();
    await jest.advanceTimersByTimeAsync(13_000);
    const res = await p;
    expect(res?.coords.latitude).toBe(HOME.lat);
    expect(sentTimes()).toEqual([t0 - 60_000]);
  });

  test('health shows service state, last success and what is waiting', async () => {
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(true);
    await task({ data: { locations: [loc(HOME.lat, HOME.lng, Date.now())] } });
    const h = await mod.getSharingHealth();
    expect(h).toMatchObject({ serviceRunning: true, queued: 0 });
    expect(h.lastOk).toBeTruthy();
  });
});
