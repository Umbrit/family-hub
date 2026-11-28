/// <reference types="jest" />
/**
 * Shared fakes for launch tests: a fake Supabase backend whose contents come from
 * globalThis.__fh (set by each test file before rendering), plus a map stub.
 */
import { renderRouter } from 'expo-router/testing-library';

export type FakeState = { signedIn: boolean; circles: number; permsDone: boolean };

const g = globalThis as unknown as { __fh: FakeState };

jest.mock('@/lib/supabase', () => {
  const state = () => (globalThis as unknown as { __fh: FakeState }).__fh;
  const user = { id: '11111111-1111-1111-1111-111111111111', email: 'amrit@example.com' };
  const circle = { id: 'c1', name: "Amrit's Family", invite_code: '123456', created_by: user.id };
  const rows = (t: string): unknown[] => {
    const s = state();
    if (t === 'profiles')
      return [{ id: user.id, display_name: 'Amrit', avatar_color: '#6C5CE7', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false }];
    if (t === 'circle_members')
      return s.circles ? [{ circle_id: circle.id, user_id: user.id, role: 'admin', joined_at: '2026-01-01', circles: circle }] : [];
    return [];
  };
  const q = (t: string): any => {
    const result = () => ({ data: rows(t), error: null, count: rows(t).length });
    const p: any = new Proxy(function () {}, {
      get(_x, prop) {
        if (prop === 'then') return (a: any, b: any) => Promise.resolve(result()).then(a, b);
        if (prop === 'maybeSingle' || prop === 'single') return () => Promise.resolve({ data: rows(t)[0] ?? null, error: null });
        return () => p;
      },
      apply: () => p,
    });
    return p;
  };
  const channel: any = { on: () => channel, subscribe: () => channel };
  return {
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: state().signedIn ? { access_token: 'x', user } : null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        startAutoRefresh() {},
        stopAutoRefresh() {},
        signOut: () => Promise.resolve({}),
      },
      from: q,
      rpc: (name: string) =>
        Promise.resolve({ data: name === 'get_invite' ? [{ code: '123456', expires_at: '2030-01-01' }] : null, error: null }),
      channel: () => channel,
      removeChannel() {},
    },
    isBaked: true,
    ensureServerConfig: () => Promise.resolve(true),
    serverConfig: () => ({ url: 'https://x.supabase.co', key: 'k' }),
    errorMessage: (e: any) => String(e?.message ?? e),
    makeSetupCode: () => null,
    parseSetupCode: () => null,
    saveServerConfig: () => Promise.resolve(),
    clearServerConfig: () => Promise.resolve(),
  };
});

jest.mock('@maplibre/maplibre-react-native', () => {
  const React = require('react');
  const { View } = require('react-native');
  const C = (p: any) => React.createElement(View, null, p.children);
  return { Map: C, Camera: React.forwardRef(function Camera() { return null; }), Marker: C, GeoJSONSource: C, Layer: () => null, NativeUserLocation: () => null };
});

/** Fails the test on React loops / unhandled navigation, the things that crash release builds. */
export async function launch(state: FakeState, initialUrl = '/') {
  g.__fh = state;
  if (state.permsDone) {
    const mod = require('@react-native-async-storage/async-storage');
    const AsyncStorage = mod.default ?? mod;
    await AsyncStorage.setItem('fh.permissionsDone', '1');
  }
  const fatal: string[] = [];
  const orig = console.error;
  jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
    const msg = a.map(String).join(' ');
    if (/Maximum update depth|Too many re-renders|action 'REPLACE'.*was not handled/.test(msg)) fatal.push(msg.slice(0, 200));
    orig(...a);
  });
  const r = await renderRouter('./src/app', { initialUrl });
  return { r, fatal };
}
