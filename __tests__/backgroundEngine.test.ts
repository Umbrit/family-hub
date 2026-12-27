/** Android's newer location engine: verified service + watcher, no system jobs. */
type Rpc = { name: string; args: { p_points?: { t: number }[] } };
const mockRpcs: Rpc[] = [];
let mockHang = false;
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'x' } } }) },
    rpc: (name: string, args: Rpc['args']) => {
      mockRpcs.push({ name, args });
      if (mockHang) return new Promise(() => undefined);
      return Promise.resolve({ data: name === 'report_locations' ? { device: 'active' } : false, error: null });
    },
  },
  ensureServerConfig: async () => true,
}));
jest.mock('@/lib/localAlerts', () => ({ deliverLocalNotifications: jest.fn(async () => undefined) }));
jest.mock('@/lib/device', () => ({ deviceId: async () => 'd', isStandby: jest.fn(async () => false), markFromServer: jest.fn() }));

const mockN = {
  state: 'NOT_RUNNING',
  refuse: 0, // how many service starts Android refuses
  starts: 0,
  watchers: [] as { interval: number; live: boolean; fire: (p: unknown) => void }[],
};
jest.mock('expo-location/next', () => {
  class PositionWatchHandle {
    w = { interval: 0, live: false, fire: (_: unknown) => undefined as void };
    constructor() {
      mockN.watchers.push(this.w);
    }
    withInterval(s: number) {
      this.w.interval = s;
      return this;
    }
    restart() {
      return true;
    }
    addListener(cb: (p: unknown) => void) {
      this.w.live = true;
      this.w.fire = cb;
    }
    status() {
      return { isSubscribed: this.w.live };
    }
    dispose() {
      this.w.live = false;
    }
  }
  return {
    PositionWatchHandle,
    LocationProfile: { DEFAULT: 'default', OTHER_NAVIGATION: 'otherNavigation' },
    Location: {
      ensureBackgroundSessionStarted: async () => {
        mockN.starts++;
        if (mockN.refuse-- > 0) throw new Error('refused');
        mockN.state = 'PROMOTED';
      },
      stopBackgroundSession: async () => {
        mockN.state = 'NOT_RUNNING';
      },
      getBackgroundSessionStatus: () => ({ state: mockN.state }),
    },
  };
});

let mod: typeof import('@/lib/location');
let Loc: Record<string, jest.Mock>;
let net: (a: unknown) => Promise<void>;
const NET = 'family-hub-location-net';
const OLD = 'family-hub-location';
let tasks: Map<string, unknown>;
let netDenied = false;
const netFix = (lat: number, t: number) => ({ data: { locations: [{ coords: { latitude: lat, longitude: -0.95, accuracy: 8, speed: 5, heading: 1, altitude: 5 }, timestamp: t }] } });
const pos = (lat: number, t: number, speed = 0) => ({ coordinates: { latitude: lat, longitude: -0.95 }, horizontalAccuracy: 8, speed, heading: 1, altitude: 5, timestamp: t });
const sent = () => mockRpcs.filter((r) => r.name === 'report_locations').flatMap((r) => r.args.p_points!.map((p) => p.t));
const settle = () => jest.advanceTimersByTimeAsync(50);
const live = () => mockN.watchers.filter((w) => w.live);
const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;

beforeEach(async () => {
  jest.resetModules();
  jest.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') });
  Object.assign(mockN, { state: 'NOT_RUNNING', refuse: 0, starts: 0, watchers: [] });
  mockRpcs.length = 0;
  mockHang = false;
  require('react-native').Platform.OS = 'android';
  Loc = require('expo-location');
  Loc.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  Loc.getBackgroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  tasks = new Map();
  netDenied = false;
  Loc.hasStartedLocationUpdatesAsync.mockImplementation(async (n: string) => tasks.has(n));
  Loc.startLocationUpdatesAsync.mockImplementation(async (n: string, o: unknown) => {
    if (n === NET && netDenied) throw new Error('background permission');
    tasks.set(n, o);
  });
  Loc.stopLocationUpdatesAsync.mockImplementation(async (n: string) => void tasks.delete(n));
  const as = require('@react-native-async-storage/async-storage');
  await (as.default ?? as).clear();
  mod = require('@/lib/location');
  net = require('expo-task-manager').defineTask.mock.calls.findLast((c: unknown[]) => c[0] === 'family-hub-location-net')[1];
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.setTimeout = realSet;
  globalThis.clearTimeout = realClear;
});

test('starts the service, a 10 s watcher and the safety net, and retires the old engine', async () => {
  tasks.set(OLD, {});
  expect(await mod.startSharing(true)).toBe(true);
  expect(live()).toHaveLength(1);
  expect(live()[0].interval).toBe(10);
  expect([...tasks.keys()]).toEqual([NET]);
  expect(tasks.get(NET)).not.toHaveProperty('foregroundService');
  expect((await mod.getSharingHealth()).serviceRunning).toBe(true);
});

test('two starts at once (app open) make one service and one watcher', async () => {
  const both = Promise.all([mod.startSharing(true), mod.startSharing(true)]);
  await settle();
  await both;
  expect(mockN.starts).toBe(1);
  expect(live()).toHaveLength(1);
});

test('a refused start is retried', async () => {
  mockN.refuse = 2;
  const p = mod.startSharing(true);
  await jest.advanceTimersByTimeAsync(3000);
  await p;
  expect(mockN.state).toBe('PROMOTED');
  expect(tasks.has(OLD)).toBe(false);
});

test('if the service never starts, the old engine is kept as a fallback', async () => {
  mockN.refuse = 99;
  const p = mod.startSharing(true);
  await jest.advanceTimersByTimeAsync(6000);
  expect(await p).toBe(true);
  expect(tasks.get(OLD)).toHaveProperty('foregroundService');
});

test('sharing works without the background permission the safety net needs', async () => {
  netDenied = true;
  expect(await mod.startSharing()).toBe(true);
  expect(live()).toHaveLength(1);
});

test('a still phone keeps sending a heartbeat', async () => {
  await mod.startSharing();
  const t0 = Date.now();
  for (let i = 0; i <= 50; i++) {
    live()[0].fire(pos(51.46, t0 + i * 10_000));
    await settle();
  }
  expect(sent()).toEqual([t0, t0 + 240_000, t0 + 480_000]);
});

test('app closed (timers stopped) with a dead connection: later fixes get everything through', async () => {
  await mod.startSharing();
  const t0 = Date.now();
  // Android freezes setTimeout: time moves on, but no timer ever fires by itself
  const frozen = async (at: number) => {
    jest.setSystemTime(t0 + at);
    for (let i = 0; i < 80; i++) await Promise.resolve();
  };
  mockHang = true;
  live()[0].fire(pos(51.46, t0, 5));
  await frozen(1000);
  mockHang = false;
  for (let i = 1; i <= 10; i++) {
    await frozen(i * 10_000);
    live()[0].fire(pos(51.46 + i * 0.001, t0 + i * 10_000, 5));
    await frozen(i * 10_000 + 500);
  }
  const all = sent();
  for (let i = 0; i <= 10; i++) expect(all).toContain(t0 + i * 10_000);
});

test('the safety net stays quiet while the watcher works, and reports when the app had been ended', async () => {
  await net(netFix(51.5, Date.now()));
  expect(sent()).toHaveLength(1);
  await mod.startSharing();
  live()[0].fire(pos(51.6, Date.now() + 1, 5));
  await settle();
  const n = sent().length;
  await net(netFix(51.7, Date.now() + 2));
  expect(sent()).toHaveLength(n);
});

test('stopping turns everything off, even right after a start', async () => {
  const a = mod.startSharing();
  const b = mod.stopSharing();
  await settle();
  await Promise.all([a, b]);
  expect(mockN.state).toBe('NOT_RUNNING');
  expect(live()).toHaveLength(0);
  expect(tasks.size).toBe(0);
});

test('a start the phone never answers does not block the next one', async () => {
  Loc.getForegroundPermissionsAsync.mockImplementationOnce(() => new Promise(() => undefined));
  mod.startSharing(true).catch(() => undefined);
  const second = mod.startSharing(true);
  await jest.advanceTimersByTimeAsync(41_000);
  expect(await second).toBe(true);
  expect(mockN.state).toBe('PROMOTED');
});

test('a watcher that went silent while closed is replaced by the safety net', async () => {
  await mod.startSharing();
  live()[0].fire(pos(51.46, Date.now()));
  await settle();
  jest.setSystemTime(Date.now() + 10 * 60_000); // e.g. Play services restarted
  const old = live()[0];
  await net(netFix(51.47, Date.now()));
  expect(old.live).toBe(false);
  expect(live()).toHaveLength(1);
  expect(live()[0].interval).toBe(10);
  expect(sent()).toHaveLength(2);
});
