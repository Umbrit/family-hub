/**
 * Crash reporting to our own Supabase table (free, no third-party service).
 * Fatal errors are saved to storage first (the app may be dying), then sent on
 * the next launch if sending right away didn't make it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import { supabase } from './supabase';

const KEY = 'fh.pendingCrashes';
type Report = { message: string; stack: string | null; context: Record<string, unknown>; app_version: string; at: string };

function build(error: unknown, context: Record<string, unknown>): Report {
  const e = error instanceof Error ? error : new Error(String(error));
  return {
    message: String(e.message).slice(0, 2000),
    stack: (e.stack ?? null)?.slice(0, 8000) ?? null,
    context: { ...context, platform: Platform.OS, osVersion: String(Platform.Version), updateId: Updates.updateId ?? 'embedded' },
    app_version: `${Application.nativeApplicationVersion ?? '?'} (${Application.nativeBuildVersion ?? '?'})`,
    at: new Date().toISOString(),
  };
}

async function send(reports: Report[]): Promise<boolean> {
  if (!reports.length) return true;
  const { error } = await supabase.from('client_errors').insert(
    reports.map((r) => ({ message: r.message, stack: r.stack, context: { ...r.context, at: r.at }, app_version: r.app_version })),
  );
  return !error;
}

async function queue(r: Report) {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Report[]) : [];
    list.push(r);
    await AsyncStorage.setItem(KEY, JSON.stringify(list.slice(-10)));
  } catch {
    // ignore
  }
}

export async function reportError(error: unknown, context: Record<string, unknown> = {}) {
  const r = build(error, context);
  await queue(r);
  await flushCrashReports();
}

export async function flushCrashReports() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Report[]) : [];
    if (list.length && (await send(list))) await AsyncStorage.removeItem(KEY);
  } catch {
    // offline: try again next launch
  }
}

let installed = false;
export function installCrashReporter() {
  if (installed) return;
  installed = true;
  const EU = (globalThis as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, f?: boolean) => void; setGlobalHandler: (h: (e: unknown, f?: boolean) => void) => void } }).ErrorUtils;
  if (EU) {
    const prev = EU.getGlobalHandler();
    EU.setGlobalHandler((e, isFatal) => {
      const r = build(e, { fatal: !!isFatal, source: 'global' });
      // write synchronously-ish, then let the default handler run
      queue(r).finally(() => send([r]).catch(() => undefined));
      prev(e, isFatal);
    });
  }
  setTimeout(() => flushCrashReports(), 4000);
}
