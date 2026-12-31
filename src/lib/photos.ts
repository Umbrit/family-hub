/**
 * Profile photos: small square JPEGs stored privately on the family's own server.
 * Phones keep a copy, and only fetch one again when profiles.photo_at changes.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import type { Crop } from './crop';
import { serverConfig, supabase } from './supabase';
import type { Profile } from './types';

type Saved = { at: string; data: string };
const key = (id: string) => `fh.photo.${id}`;

let photos: Record<string, Saved> = {};
const listeners = new Set<() => void>();
const set = (id: string, p: Saved | null) => {
  const next = { ...photos };
  if (p) next[id] = p;
  else delete next[id];
  photos = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** the photo as an image uri, or null to show their initials */
export function usePhoto(id: string | null | undefined): string | null {
  const p = useSyncExternalStore(subscribe, () => (id ? photos[id] : undefined));
  return p ? `data:image/jpeg;base64,${p.data}` : null;
}

const busy = new Set<string>();
/** Bring the photos on this phone in line with the profiles: saved copy first, then anything newer. */
export async function syncPhotos(profiles: Pick<Profile, 'id' | 'photo_at'>[]) {
  await Promise.all(
    profiles.map(async ({ id, photo_at }) => {
      if (!photo_at) {
        if (photos[id]) set(id, null);
        await AsyncStorage.removeItem(key(id)).catch(() => undefined);
        return;
      }
      if (photos[id]?.at === photo_at || busy.has(id)) return;
      busy.add(id);
      try {
        const raw = await AsyncStorage.getItem(key(id)).catch(() => null);
        const saved = raw ? (JSON.parse(raw) as Saved) : null;
        if (saved && !photos[id]) set(id, saved);
        if (saved?.at === photo_at) return;
        const { data } = await supabase.from('profile_photos').select('data').eq('user_id', id).maybeSingle();
        if (!data) return;
        const fresh = { at: photo_at, data: (data as { data: string }).data };
        set(id, fresh);
        await AsyncStorage.setItem(key(id), JSON.stringify(fresh));
      } catch {
        // offline: the next change or app start tries again
      } finally {
        busy.delete(id);
      }
    }),
  );
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

async function shrink(body: File | Uint8Array, headers: Record<string, string>): Promise<Uint8Array> {
  const cfg = serverConfig();
  const { data } = await supabase.auth.getSession();
  if (!cfg || !data.session) throw new Error('You’re signed out');
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 60_000);
  try {
    const res = await fetch(`${cfg.url}/functions/v1/photo`, {
      method: 'POST',
      headers: { authorization: `Bearer ${data.session.access_token}`, apikey: cfg.key, 'content-type': 'application/octet-stream', ...headers },
      body: body as unknown as BodyInit,
      signal: stop.signal,
    });
    if (!res.ok) {
      const why = await res.json().catch(() => null);
      throw new Error((why as { error?: string } | null)?.error ?? 'Please try again.');
    }
    return new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    throw stop.signal.aborted ? new Error('That took too long. Check your connection and try again.') : e;
  } finally {
    clearTimeout(timer);
  }
}

/** Open the phone's photo picker. Null if they changed their mind. */
export async function pickPhoto(): Promise<File | null> {
  const r = await File.pickFileAsync({ mimeTypes: 'image/*' });
  return r.canceled ? null : r.result;
}

/** The whole photo, the right way up and small enough to move around on screen. */
export const preparePhoto = (file: File) => shrink(file, { 'x-fit': '1080' });

/** Cut out the chosen square and save it as your photo. */
export async function savePhoto(userId: string, prepared: Uint8Array, crop: Crop) {
  const small = toBase64(await shrink(prepared, { 'x-crop': `${crop.left},${crop.top},${crop.size}` }));
  const { data, error } = await supabase.rpc('set_profile_photo', { p_data: small });
  if (error) throw error;
  await remember(userId, { at: String(data), data: small });
  return String(data);
}

export async function removePhoto(userId: string) {
  const { error } = await supabase.rpc('set_profile_photo', { p_data: null });
  if (error) throw error;
  set(userId, null);
  await AsyncStorage.removeItem(key(userId)).catch(() => undefined);
}

async function remember(id: string, p: Saved) {
  set(id, p);
  await AsyncStorage.setItem(key(id), JSON.stringify(p)).catch(() => undefined);
}
