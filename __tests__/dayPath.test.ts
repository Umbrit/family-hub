import { buildDay, cleanFixes, fracToTime, positionAt, segmentAt, shares, timeToFrac, type Fix } from '@/lib/dayPath';
import type { Place } from '@/lib/types';

const T0 = new Date('2026-12-30T09:00:00Z').getTime();
const fix = (min: number, north: number, acc = 8): Fix => ({ lat: 51.5 + north / 111_195, lng: -0.1, accuracy: acc, recorded_at: new Date(T0 + min * 60_000).toISOString() });
const home = { id: 'h', name: 'Home', lat: 51.5, lng: -0.1, radius: 120 } as Place;
const range = (a: number, b: number, step: number) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
const stay = (a: number, b: number, north: number) => range(a, b, 4).map((m) => fix(m, north + (m % 3) * 4));
const go = (a: number, b: number, from: number, to: number) => range(a, b, 1 / 6).map((m) => fix(m, from + ((to - from) * (m - a)) / (b - a)));

test('home, a walk, a stop, and back home', () => {
  const day = buildDay([...stay(0, 60, 0), ...go(61, 81, 0, 1600), ...stay(82, 122, 1600), ...go(123, 143, 1600, 0), ...stay(144, 200, 0)], [home]);
  expect(day.map((s) => s.kind)).toEqual(['stop', 'move', 'stop', 'move', 'stop']);
  expect(day[0]).toMatchObject({ place: { name: 'Home' } });
  expect(day[2]).toMatchObject({ place: null });
  const walk = day[1];
  if (walk.kind !== 'move') throw new Error();
  expect(walk.mode).toBe('walk');
  // counted from the edge of Home's zone
  expect(walk.distance).toBeGreaterThan(1250);
  expect(walk.distance).toBeLessThan(1750);
  // every segment starts where the last one ended, so the slider has no holes
  for (let i = 1; i < day.length; i++) expect(Math.abs(day[i].from - day[i - 1].to)).toBeLessThan(2 * 60_000);
});

test('sitting at home all day with GPS wobble is one stop, not journeys', () => {
  const day = buildDay(range(0, 400, 4).map((m, i) => fix(m, [0, 12, -20, 35, 5][i % 5], 10)), [home]);
  expect(day).toHaveLength(1);
  expect(day[0].kind).toBe('stop');
});

test('a long silence is shown as no updates, not as a stay', () => {
  const day = buildDay([...stay(0, 60, 0), ...stay(700, 760, 0)], [home]);
  expect(day.map((s) => s.kind)).toEqual(['stop', 'gap', 'stop']);
});

test('a lone update between two silences is still shown', () => {
  const day = buildDay([...stay(0, 60, 0), fix(200, 5000), ...stay(400, 460, 0)], [home]);
  expect(day.map((s) => s.kind)).toEqual(['stop', 'gap', 'stop', 'gap', 'stop']);
  expect(day[2]).toMatchObject({ place: null, from: T0 + 200 * 60_000 });
});

test('one stray fix is ignored', () => {
  const pts = stay(0, 12, 0);
  expect(cleanFixes([...pts, fix(8.5, 900)]).some((p) => p.lat > 51.505)).toBe(false);
});

test('a single fix still shows where they were; no fixes gives nothing', () => {
  expect(buildDay([fix(0, 0)], [home])).toMatchObject([{ kind: 'stop', place: { id: 'h' } }]);
  expect(buildDay([], [home])).toEqual([]);
});

test('slider: goes both ways, covers first to last, and gives short trips room', () => {
  const day = buildDay([...stay(0, 600, 0), ...go(601, 609, 0, 1600), ...stay(610, 900, 1600)], [home]);
  const sh = shares(day);
  expect(sh.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  expect(fracToTime(day, sh, 0)).toBe(day[0].from);
  expect(fracToTime(day, sh, 1)).toBe(day[day.length - 1].to);
  for (const f of [0.1, 0.45, 0.5, 0.9]) expect(timeToFrac(day, sh, fracToTime(day, sh, f))).toBeCloseTo(f, 1);
  const k = day.findIndex((s) => s.kind === 'move');
  expect(sh[k]).toBeGreaterThan(0.15);
  const mid = (day[k].from + day[k].to) / 2;
  expect(segmentAt(day, mid)).toBe(k);
  expect(positionAt(day[k], mid).lat).toBeGreaterThan(51.503);
});

test('a walk, a drive and a walk in one outing are three journeys, without holes', () => {
  const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
  const leg = (mode: string, a: number, b: number) => ({ id: mode + a, mode, started_at: at(a), ended_at: at(b), status: 'done', max_speed: 5, passengers: [], distance_m: 1 }) as never;
  const fixes = [...stay(0, 30, 0), ...go(31, 41, 0, 800), ...go(41.2, 51, 900, 7000), ...go(51.2, 61, 7050, 7800), ...stay(62, 90, 7800)];
  const day = buildDay(fixes, [home], [leg('walk', 31, 41.2), leg('drive', 41.2, 51.2), leg('walk', 51.2, 61)]);
  const moves = day.filter((s) => s.kind === 'move');
  expect(moves.map((m) => (m.kind === 'move' ? m.mode : ''))).toEqual(['walk', 'drive', 'walk']);
  expect(moves[1].from).toBe(moves[0].to);
  expect(moves[2].from).toBe(moves[1].to);
  // two rows of the same kind are one journey
  expect(buildDay(fixes, [home], [leg('drive', 31, 41.2), leg('drive', 41.2, 61)]).filter((s) => s.kind === 'move')).toHaveLength(1);
});
