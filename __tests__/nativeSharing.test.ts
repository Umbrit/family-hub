/** Android: the app only switches the native service on and off. These check it does so at the right times. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Platform } from 'react-native';

const status = { enabled: false, hasKey: false, running: false, offReason: null as string | null, queued: 0, lastOk: 0, lastFix: 0, lastError: null, state: null, unrestricted: false };
const mockNative = {
  start: jest.fn(async () => undefined),
  stop: jest.fn(async () => undefined),
  forget: jest.fn(async () => undefined),
  setOpen: jest.fn(async () => undefined),
  sync: jest.fn(async () => undefined),
  status: jest.fn(async () => status),
  askUnrestricted: jest.fn(async () => undefined),
};
jest.mock('expo', () => ({ requireOptionalNativeModule: () => mockNative }));
const mockRpc = jest.fn();
jest.mock('@/lib/supabase', () => ({
  serverConfig: () => ({ url: 'https://x.test', key: 'anon' }),
  ensureServerConfig: async () => true,
  supabase: { rpc: (...a: unknown[]) => mockRpc(...a), auth: { getSession: async () => ({ data: { session: null } }) } },
}));
jest.mock('@/lib/device', () => ({ deviceId: async () => 'phone-1234', isStandby: jest.fn(async () => false), markFromServer: jest.fn() }));

let mod: typeof import('@/lib/location');
beforeAll(() => {
  Object.defineProperty(Platform, 'OS', { get: () => 'android', configurable: true });
  mod = require('@/lib/location');
});
beforeEach(async () => {
  jest.clearAllMocks();
  Object.assign(status, { enabled: false, hasKey: false, running: false, offReason: null, unrestricted: false });
  mockRpc.mockResolvedValue({ data: 'secret', error: null });
  (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
  (Location.getBackgroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
  (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(false);
  await AsyncStorage.clear();
});

test('first start gets a key for this phone and never uses the old engine', async () => {
  expect(await mod.startSharing()).toBe(true);
  expect(mockRpc).toHaveBeenCalledWith('device_key', { p_device: 'phone-1234' });
  expect(mockNative.start).toHaveBeenCalledWith('https://x.test', 'anon', 'secret', false);
  expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
});

test('a phone with a working key keeps it, also offline', async () => {
  status.hasKey = true;
  mockRpc.mockRejectedValue(new Error('offline'));
  await mod.startSharing();
  expect(mockNative.start).toHaveBeenCalledWith('https://x.test', 'anon', '', false);
});

test('a key the server no longer knows is replaced', async () => {
  Object.assign(status, { hasKey: true, offReason: 'unknown' });
  await mod.startSharing();
  expect(mockNative.start).toHaveBeenCalledWith('https://x.test', 'anon', 'secret', false);
});

test('updating from an older version switches its background tasks off', async () => {
  (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(true);
  await mod.startSharing();
  expect((Location.stopLocationUpdatesAsync as jest.Mock).mock.calls.map((c) => c[0]).sort()).toEqual(['family-hub-location', 'family-hub-location-net']);
});

test('no permission, or a spare phone: never started', async () => {
  (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'denied' });
  expect(await mod.startSharing()).toBe(false);
  (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
  require('@/lib/device').isStandby.mockResolvedValueOnce(true);
  expect(await mod.startSharing()).toBe(false);
  expect(mockNative.start).not.toHaveBeenCalled();
  expect(mockNative.stop).toHaveBeenCalled();
});

test('signing out forgets the key on the phone and on the server', async () => {
  await mod.clearQueue();
  expect(mockNative.forget).toHaveBeenCalled();
  expect(mockRpc).toHaveBeenCalledWith('forget_device_key', { p_device: 'phone-1234' });
});

test('asks to run in the background once a week at most, and not when already allowed', async () => {
  const yes = jest.fn(async () => true);
  await mod.offerUnrestricted(yes);
  await mod.offerUnrestricted(yes);
  expect(yes).toHaveBeenCalledTimes(1);
  expect(mockNative.askUnrestricted).toHaveBeenCalledTimes(1);
  await AsyncStorage.clear();
  status.unrestricted = true;
  await mod.offerUnrestricted(yes);
  expect(yes).toHaveBeenCalledTimes(1);
});
