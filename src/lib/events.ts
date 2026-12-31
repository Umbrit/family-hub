/** Shared family events: types and pure date logic (no React). */
import { clockTime, haversine } from './format';
import type { Member } from './types';

export type Repeat = 'never' | 'weekly' | 'monthly' | 'yearly';
export type Reply = 'yes' | 'maybe' | 'no';
export type FamilyEvent = {
  id: string;
  circle_id: string;
  title: string;
  emoji: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  tz: string;
  place_id: string | null;
  place_name: string | null;
  lat: number | null;
  lng: number | null;
  notes: string | null;
  repeats: Repeat;
  remind_min: number | null;
  created_by: string | null;
  event_replies: { user_id: string; status: Reply }[];
};

export const EVENT_EMOJIS = ['📅', '🎂', '🍽️', '⚽', '🎬', '🎉', '✈️', '🩺', '🏫', '🛒', '🙏', '🎄'];
export const REPEATS: { id: Repeat; label: string }[] = [
  { id: 'never', label: 'Never' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' },
];
export const reminders = (allDay: boolean): { min: number | null; label: string }[] =>
  allDay
    ? [
        { min: null, label: 'None' },
        { min: 0, label: '9am that day' },
        { min: 1440, label: 'Day before' },
      ]
    : [
        { min: null, label: 'None' },
        { min: 0, label: 'At start' },
        { min: 15, label: '15 min' },
        { min: 60, label: '1 hour' },
        { min: 1440, label: '1 day' },
      ];

const HOUR = 3_600_000;
export const startOf = (e: FamilyEvent) => new Date(e.starts_at).getTime();
/** no end time given: treat it as lasting 3 hours (the server does the same) */
export function endOf(e: FamilyEvent): number {
  if (e.ends_at) return new Date(e.ends_at).getTime();
  if (!e.all_day) return startOf(e) + 3 * HOUR;
  const d = new Date(e.starts_at);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}
export const isPast = (e: FamilyEvent, now = Date.now()) => endOf(e) <= now;
export const isOn = (e: FamilyEvent, now = Date.now()) => startOf(e) <= now && !isPast(e, now);

export const midnight = (t: number | Date) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d;
};
/** whole calendar days from today (clock changes don't matter) */
export const daysAway = (t: number, now = Date.now()) => Math.round((midnight(t).getTime() - midnight(now).getTime()) / (24 * HOUR));

export function dayName(t: number, now = Date.now()): string {
  const n = daysAway(t, now);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const d = new Date(t);
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : null) });
}

export function timeText(e: FamilyEvent): string {
  if (e.all_day) return 'All day';
  return e.ends_at ? `${clockTime(e.starts_at)} – ${clockTime(e.ends_at)}` : clockTime(e.starts_at);
}
export const whenText = (e: FamilyEvent, now = Date.now()) => (isOn(e, now) && !e.all_day ? `Now · ${timeText(e)}` : `${dayName(startOf(e), now)} · ${timeText(e)}`);

export type Group = { title: string; data: FamilyEvent[] };
/** what's coming, in sections: Today, Tomorrow, This week, then by month */
export function groupEvents(events: FamilyEvent[], now = Date.now()): Group[] {
  const out: Group[] = [];
  for (const e of [...events].filter((x) => !isPast(x, now)).sort((a, b) => startOf(a) - startOf(b))) {
    const n = daysAway(startOf(e), now);
    const d = new Date(e.starts_at);
    const title =
      n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 7 ? 'This week' : d.toLocaleDateString([], { month: 'long', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : null) });
    if (out[out.length - 1]?.title !== title) out.push({ title, data: [] });
    out[out.length - 1].data.push(e);
  }
  return out;
}
export const pastEvents = (events: FamilyEvent[], now = Date.now()) => events.filter((e) => isPast(e, now)).sort((a, b) => startOf(b) - startOf(a));

/** the one worth showing on the map screen: on now, or starting within a day */
export const nextUp = (events: FamilyEvent[], now = Date.now()) =>
  events.filter((e) => !isPast(e, now) && startOf(e) - now < 24 * HOUR).sort((a, b) => startOf(a) - startOf(b))[0];

/** worth showing who's nearly there: from 2 hours before until it ends */
export const isLive = (e: FamilyEvent, now = Date.now()) => !e.all_day && startOf(e) - now < 2 * HOUR && !isPast(e, now);

/** metres from the event, 0 when they're there, null when we can't tell */
export function distanceTo(e: FamilyEvent, m: Member): number | null {
  const l = m.location;
  if (!l || m.sharing_paused || e.lat == null || e.lng == null) return null;
  if (e.place_id && l.place_id === e.place_id) return 0;
  const d = haversine(l.lat, l.lng, e.lat, e.lng);
  return d <= 200 ? 0 : d;
}

/** six weeks of dates for a month grid, Monday first */
export function monthGrid(year: number, month: number): Date[] {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - lead + i));
}

/** a day plus minutes after midnight, as shown on the clock (right on days the clocks change) */
export const at = (day: Date, mins: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, mins);
/** when it ends: an end at or before the start means the next day */
export function endAt(day: Date, start: number, end: number) {
  const d = new Date(day);
  if (end <= start) d.setDate(d.getDate() + 1);
  return at(d, end);
}
