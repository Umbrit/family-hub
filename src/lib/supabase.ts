import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { fetchWithTimeout } from './netFetch';

/**
 * The backend can be baked in at build time (EXPO_PUBLIC_SUPABASE_*), or entered
 * in the app on first launch / via a family "setup code". That way one APK works
 * for any family's own free Supabase project.
 */
const BAKED_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const BAKED_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
const CONFIG_KEY = 'fh.server.v1';

export type ServerConfig = { url: string; key: string };

const valid = (c: Partial<ServerConfig> | null | undefined): c is ServerConfig =>
  !!c && typeof c.url === 'string' && /^https:\/\/[^\s/]+/.test(c.url) && typeof c.key === 'string' && c.key.length > 20;

export const isBaked = valid({ url: BAKED_URL, key: BAKED_KEY });

function makeClient(c: ServerConfig | null): SupabaseClient {
  return createClient(c?.url ?? 'https://not-configured.invalid', c?.key ?? 'not-configured-key-000000000000', {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    // every request has a deadline: React Native waits forever on a dead connection otherwise
    global: { fetch: (input, init) => fetchWithTimeout(input, init) },
  });
}

let current: ServerConfig | null = isBaked ? { url: BAKED_URL, key: BAKED_KEY } : null;

// `export let` is a live binding: every module sees the replaced client.
// eslint-disable-next-line import/no-mutable-exports
export let supabase: SupabaseClient = makeClient(current);

export function serverConfig(): ServerConfig | null {
  return current;
}

let loading: Promise<boolean> | null = null;

/** Load a saved server config (no-op when baked in). Returns true when configured. */
export function ensureServerConfig(): Promise<boolean> {
  if (current) return Promise.resolve(true);
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(CONFIG_KEY);
        const saved = raw ? (JSON.parse(raw) as ServerConfig) : null;
        if (valid(saved)) {
          current = saved;
          supabase = makeClient(saved);
        }
      } catch {
        // ignore corrupt config
      }
      loading = null;
      return !!current;
    })();
  }
  return loading;
}

function normalizeUrl(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (/^[a-z0-9]{20}$/i.test(u)) u = `https://${u}.supabase.co`; // bare project ref
  if (!/^https?:\/\//.test(u)) u = `https://${u}`;
  return u.replace(/\/rest\/v1$/, '');
}

/** Check the server answers with this key, then save it. Throws a readable error. */
export async function saveServerConfig(urlInput: string, keyInput: string): Promise<void> {
  const cfg = { url: normalizeUrl(urlInput), key: keyInput.trim() };
  if (!valid(cfg)) throw new Error('Enter your Supabase Project URL (https://….supabase.co) and the anon / publishable key.');
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/auth/v1/settings`, { headers: { apikey: cfg.key } });
  } catch {
    throw new Error(`Could not reach ${cfg.url}. Check the address and your internet connection.`);
  }
  if (res.status === 401 || res.status === 403) throw new Error('The server rejected that key. Copy the "anon public" (or "publishable") key from Supabase → Project Settings → API.');
  if (!res.ok) throw new Error(`Server answered ${res.status}. Is this a Supabase project URL?`);
  // and the Family Hub database is installed
  const rpc = await fetch(`${cfg.url}/rest/v1/rpc/gen_invite_code`, {
    method: 'POST',
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
    body: '{}',
  }).catch(() => null);
  if (rpc && rpc.status === 404) {
    throw new Error('Connected, but the Family Hub database isn\'t set up yet. Run the SQL file from supabase/migrations in the Supabase SQL Editor first.');
  }
  await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  current = cfg;
  supabase = makeClient(cfg);
}

export async function clearServerConfig(): Promise<void> {
  await AsyncStorage.removeItem(CONFIG_KEY);
  if (!isBaked) {
    current = null;
    supabase = makeClient(null);
  }
}

/** Short text code family members paste on first launch. */
export function makeSetupCode(c: ServerConfig | null = current): string | null {
  if (!c) return null;
  const ref = c.url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co$/i)?.[1];
  return `FH1:${ref ?? c.url}:${c.key}`;
}

export function parseSetupCode(text: string): ServerConfig | null {
  const t = text.trim();
  const fh = t.match(/FH1:([^\s:]+(?::\/\/[^\s:]+)?):([A-Za-z0-9._\-]+)/);
  if (fh) return { url: normalizeUrl(fh[1]), key: fh[2] };
  const link = t.match(/familyhub:\/\/connect\?([^\s]+)/);
  if (link) {
    const q = new URLSearchParams(link[1]);
    const u = q.get('u');
    const k = q.get('k');
    if (u && k) return { url: normalizeUrl(u), key: k };
  }
  return null;
}

// Refresh tokens only while the app is in the foreground (recommended for RN).
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

export function errorMessage(e: unknown): string {
  if (!e) return 'Something went wrong';
  if (typeof e === 'string') return e;
  if (typeof e === 'object' && e && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong';
}
