import { cropOf, settle } from '@/lib/crop';
import { at, daysAway, distanceTo, endAt, endOf, groupEvents, isLive, monthGrid, nextUp, pastEvents, type FamilyEvent } from '@/lib/events';
import type { Member } from '@/lib/types';

const now = new Date(2026, 11, 31, 13, 0).getTime();
const ev = (id: string, start: Date, more: Partial<FamilyEvent> = {}): FamilyEvent => ({
  id, circle_id: 'c', title: id, emoji: '📅', starts_at: start.toISOString(), ends_at: null, all_day: false, tz: 'Europe/London', place_id: null, place_name: null,
  lat: null, lng: null, notes: null, repeats: 'never', remind_min: null, created_by: null, event_replies: [], ...more,
});

test('events are grouped by when they are, soonest first', () => {
  const list = [
    ev('far', new Date(2027, 1, 3, 9)), ev('tomorrow', new Date(2027, 0, 1, 0, 30)), ev('tonight', new Date(2026, 11, 31, 23, 30)),
    ev('gone', new Date(2026, 11, 31, 9)), ev('on', new Date(2026, 11, 31, 12)), ev('today all day', new Date(2026, 11, 31), { all_day: true }), ev('week', new Date(2027, 0, 5, 9)),
  ];
  expect(groupEvents(list, now).map((g) => [g.title.split(' ')[0], g.data.map((e) => e.id)])).toEqual([
    ['Today', ['today all day', 'on', 'tonight']], ['Tomorrow', ['tomorrow']], ['This', ['week']], [expect.any(String), ['far']],
  ]);
  expect(pastEvents(list, now).map((e) => e.id)).toEqual(['gone']);
  expect(nextUp(list, now)?.id).toBe('today all day');
  expect(nextUp([list[0]], now)).toBeUndefined();
});

test('times: past midnight, all day, and which day it is', () => {
  const day = new Date(2026, 11, 31);
  expect(endAt(day, 20 * 60, 60)).toEqual(new Date(2027, 0, 1, 1, 0)); // 20:00 to 01:00
  expect(endAt(day, 20 * 60, 21 * 60)).toEqual(new Date(2026, 11, 31, 21, 0));
  expect(at(new Date(2027, 2, 28), 18 * 60).getHours()).toBe(18); // the day the clocks change
  expect(endOf(ev('a', day, { all_day: true }))).toBe(new Date(2027, 0, 1).getTime());
  expect(daysAway(new Date(2027, 0, 1, 0, 5).getTime(), new Date(2026, 11, 31, 23, 55).getTime())).toBe(1);
  expect(monthGrid(2027, 0)[0]).toEqual(new Date(2026, 11, 28)); // Monday before 1 Jan
});

test('who is there', () => {
  const m = (lat: number, more = {}) => ({ sharing_paused: false, location: { lat, lng: 0, place_id: null, ...more } }) as unknown as Member;
  const e = ev('x', new Date(now + 3_600_000), { lat: 51.5, lng: 0, place_id: 'p' });
  expect(isLive(e, now)).toBe(true);
  expect(isLive(ev('y', new Date(now + 5 * 3_600_000)), now)).toBe(false);
  expect(distanceTo(e, m(51.5005))).toBe(0);
  expect(distanceTo(e, m(51.51))).toBeGreaterThan(1000);
  expect(distanceTo(e, m(51.6, { place_id: 'p' }))).toBe(0);
  expect(distanceTo(e, { ...m(51.5), sharing_paused: true })).toBeNull();
  expect(distanceTo(ev('z', new Date(now)), m(51.5))).toBeNull();
});

test('cropping a photo', () => {
  // a 3:4 photo starts centred: full width, the middle of the height
  expect(cropOf({ scale: 1, x: 0, y: 0 }, 810, 1080, 300)).toEqual({ left: 0, top: 0.125, size: 1 });
  // it can't be dragged off the edge or zoomed out past it
  expect(settle({ scale: 0.3, x: 500, y: 500 }, 810, 1080, 300)).toEqual({ scale: 1, x: 0, y: 50 });
  expect(settle({ scale: 99, x: 0, y: 0 }, 810, 1080, 300).scale).toBe(5);
  const c = cropOf(settle({ scale: 2, x: 999, y: -999 }, 810, 1080, 300), 810, 1080, 300); // pushed into the bottom left corner
  expect(c.left).toBeCloseTo(0);
  expect(c.size).toBeCloseTo(0.5);
  expect(c.top + (c.size * 810) / 1080).toBeCloseTo(1);
});
