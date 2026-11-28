import { currentUnits } from './units';

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

const MILE = 1609.34;
const miles = (m: number) => {
  const mi = m / MILE;
  return `${mi.toFixed(mi < 10 ? 1 : 0)} mi`;
};
const metres = (m: number) => `${m < 100 ? Math.round(m) : Math.round(m / 10) * 10} m`;

/** distance in the units chosen in Settings (UK: metres when close, miles further) */
export function distance(m: number): string {
  const u = currentUnits();
  if (u === 'us') return m < MILE / 10 ? `${Math.round(m * 3.281)} ft` : miles(m);
  if (u === 'uk') return m < 1000 ? metres(m) : miles(m);
  return m < 1000 ? metres(m) : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

export function speed(ms: number | null | undefined): string {
  const v = Math.max(0, ms ?? 0);
  return currentUnits() === 'metric' ? `${Math.round(v * 3.6)} km/h` : `${Math.round(v * 2.237)} mph`;
}

export function duration(fromIso: string, toIso: string | null): string {
  const mins = Math.max(1, Math.round(((toIso ? new Date(toIso).getTime() : Date.now()) - new Date(fromIso).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} hr ${mins % 60} min`;
}

export function battery(level: number | null | undefined): string {
  if (level == null || level < 0) return '—';
  return `${Math.round(level * 100)}%`;
}

export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}
