import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import { errorMessage, supabase } from './supabase';
import type { Circle } from './types';

export const SITE_URL = 'https://umbrit.github.io/family-hub';
const PENDING_KEY = 'fh.pendingJoinCode';

export const joinLink = (code: string) => `${SITE_URL}/join/?c=${code}`;
export const cleanCode = (t: string) => t.replace(/[^0-9]/g, '').slice(0, 6);
export const prettyCode = (c: string) => (c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c);

/** Code from a tapped invite link, kept until the person has an account. */
export async function setPendingCode(code: string | null) {
  if (code) await AsyncStorage.setItem(PENDING_KEY, cleanCode(code));
  else await AsyncStorage.removeItem(PENDING_KEY);
}
export async function getPendingCode(): Promise<string | null> {
  return AsyncStorage.getItem(PENDING_KEY);
}

export async function joinWithCode(code: string): Promise<{ circle?: Circle; error?: string }> {
  const c = cleanCode(code);
  if (c.length !== 6) return { error: 'Enter the 6-digit code from your family.' };
  const { data, error } = await supabase.rpc('join_circle', { p_code: c });
  if (error) return { error: errorMessage(error) };
  const circle = data as Circle | null;
  if (!circle?.id) return { error: "That code didn't work. Codes expire after 7 days. Ask for a new one." };
  await setPendingCode(null);
  return { circle };
}

export function inviteMessage(circleName: string, code: string) {
  return `Join our family "${circleName}" on Family Hub 💜\n\nTap to join: ${joinLink(code)}\n\nOr open the app and enter code ${prettyCode(code)}`;
}

/** Current invite code for a circle (auto-refreshed by the server when expired). */
export function useInvite(circleId: string | null | undefined) {
  const [code, setCode] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!circleId) return;
    const { data } = await supabase.rpc('get_invite', { p_circle: circleId });
    const row = (data as { code: string; expires_at: string }[] | null)?.[0];
    if (row) {
      setCode(row.code);
      setExpires(row.expires_at);
    }
  }, [circleId]);

  const renew = useCallback(async () => {
    if (!circleId) return;
    await supabase.rpc('regenerate_invite_code', { p_circle: circleId });
    await load();
  }, [circleId, load]);

  useEffect(() => {
    load();
  }, [load]);

  return { code, expires, reload: load, renew };
}
