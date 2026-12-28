/** Ring a phone, no-show alerts and inactivity alerts. */
import { supabase } from './supabase';

export type RingStatus = 'waiting' | 'ringing' | 'stopped' | 'missed';
export type NoShowAlert = {
  id: string;
  subject_id: string;
  place_id: string;
  /** HH:MM:SS */
  at_time: string;
  /** ISO weekdays, 1 = Monday; empty = once, on on_date */
  days: number[];
  on_date: string | null;
  grace_min: number;
  enabled: boolean;
};
export type InactivityAlert = { id: string; subject_id: string; hours: number; enabled: boolean };

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const phoneZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/London';

export const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** wraps round midnight */
export const addMinutes = (mins: number, by: number) => (((mins + by) % 1440) + 1440) % 1440;

export function daysText(days: number[], onDate: string | null, today = new Date()): string {
  if (days.length === 0) return onDate === isoDate(today) ? 'Today only' : 'Once';
  const d = [...days].sort((a, b) => a - b).join('');
  if (d === '1234567') return 'Every day';
  if (d === '12345') return 'Weekdays';
  if (d === '67') return 'Weekends';
  return [...days].sort((a, b) => a - b).map((x) => DAYS[x - 1]).join(', ');
}

/** the date on this phone (not in UTC) */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** a one-off alert: today, or tomorrow if that time has already gone */
export function onceDate(mins: number, now = new Date()): string {
  const passed = mins <= now.getHours() * 60 + now.getMinutes();
  const d = new Date(now);
  if (passed) d.setDate(d.getDate() + 1);
  return isoDate(d);
}

export async function ringPhone(userId: string): Promise<{ id: string; status: RingStatus; left: number }> {
  const { data, error } = await supabase.rpc('ring_phone', { p_user: userId });
  if (error) throw error;
  return data as { id: string; status: RingStatus; left: number };
}

export async function ringStatus(ringId: string): Promise<RingStatus | null> {
  const { data } = await supabase.from('phone_rings').select('status').eq('id', ringId).maybeSingle();
  return (data as { status: RingStatus } | null)?.status ?? null;
}

export async function ringsLeft(): Promise<number | null> {
  const { data, error } = await supabase.rpc('rings_left');
  return error || typeof data !== 'number' ? null : data;
}
