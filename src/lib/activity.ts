import type { IconName } from '@/components/ui';
import type { MemberLocation, Trip } from './types';

export type Activity = 'still' | 'walking' | 'running' | 'cycling' | 'driving' | 'train' | 'flying';
export type TripMode = 'walk' | 'run' | 'cycle' | 'drive' | 'train' | 'fly';

export const ACTIVITY: Record<Exclude<Activity, 'still'>, { label: string; icon: IconName; showSpeed: boolean }> = {
  walking: { label: 'Walking', icon: 'walk', showSpeed: false },
  running: { label: 'Running', icon: 'footsteps', showSpeed: false },
  cycling: { label: 'Cycling', icon: 'bicycle', showSpeed: true },
  driving: { label: 'Driving', icon: 'car', showSpeed: true },
  train: { label: 'On a train', icon: 'train', showSpeed: true },
  flying: { label: 'Flying ✈️', icon: 'airplane', showSpeed: false },
};

export const TRIP_MODE: Record<TripMode, { past: string; now: string; icon: IconName; noun: string; plural: string }> = {
  walk: { past: 'Walked', now: 'Walking now', icon: 'walk', noun: 'walk', plural: 'walks' },
  run: { past: 'Ran', now: 'Running now', icon: 'footsteps', noun: 'run', plural: 'runs' },
  cycle: { past: 'Cycled', now: 'Cycling now', icon: 'bicycle', noun: 'ride', plural: 'rides' },
  drive: { past: 'Drove', now: 'Driving now', icon: 'car', noun: 'drive', plural: 'drives' },
  train: { past: 'Train,', now: 'On a train', icon: 'train', noun: 'train ride', plural: 'train rides' },
  fly: { past: 'Flew', now: 'Flying now', icon: 'airplane', noun: 'flight', plural: 'flights' },
};

/** Live activity for a location row (older rows only have is_driving). */
export function activityOf(l: Pick<MemberLocation, 'activity' | 'is_driving' | 'vehicle'> | null | undefined): Activity {
  if (!l) return 'still';
  // the server keeps saying 'driving' for trains, and for a few minutes after someone gets out of the car
  if (l.activity === 'driving' && l.vehicle !== undefined) return l.vehicle === 'train' ? 'train' : l.vehicle ? 'driving' : 'still';
  if (l.activity) return l.activity;
  return l.is_driving ? 'driving' : 'still';
}

export function tripMode(t: Pick<Trip, 'mode' | 'rail'>): TripMode {
  if (t.rail && (t.mode ?? 'drive') === 'drive') return 'train';
  return t.mode ?? 'drive';
}
