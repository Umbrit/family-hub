import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

const KEY = 'fh.permissionsDone';
let value: boolean | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function load() {
  value = (await AsyncStorage.getItem(KEY)) === '1';
  emit();
}

export async function setPermissionsDone(done: boolean) {
  await AsyncStorage.setItem(KEY, done ? '1' : '0');
  value = done;
  emit();
}

/** null while loading */
export function usePermissionsDone(): boolean | null {
  useEffect(() => {
    if (value === null) load();
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => value,
  );
}
