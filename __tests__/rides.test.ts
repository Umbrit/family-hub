import { activityOf, tripMode } from '@/lib/activity';
import { groupRides, ridingWith } from '@/lib/rides';
import type { Member } from '@/lib/types';
import { classify, type Pt } from '../supabase/functions/rail/classify';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const m = (id: string, ago: number, riding_with: string[], more: object = {}) =>
  ({
    id, display_name: id, avatar_color: '#000', sharing_paused: false,
    location: { lat: 51 + ago / 1000, lng: 0, speed: 12, heading: 90, activity: 'driving', is_driving: true, vehicle: 'car', riding_with, updated_at: new Date(NOW - ago * 1000).toISOString(), ...more },
  }) as unknown as Member;
const ids = (ms: Member[]) => groupRides(ms, NOW).map((r) => r.key).sort();

describe('sharing a car', () => {
  it('one car for people travelling together, at the newest fix', () => {
    const r = groupRides([m('a', 9, ['b']), m('b', 3, ['a'])], NOW);
    expect(r).toHaveLength(1);
    expect(r[0].lat).toBeCloseTo(51.003);
    expect(ridingWith(r, 'a')).toEqual(['b']);
  });
  it('the person who reported last decides', () => {
    expect(ids([m('a', 9, ['b']), m('b', 3, [])])).toEqual(['a', 'b']);
    expect(ids([m('a', 9, []), m('b', 3, ['a'])])).toEqual(['a+b']);
  });
  it('driving off leaves the person standing there outside, before their phone says so', () => {
    expect(ids([m('out', 20, ['driver'], { speed: 0 }), m('driver', 2, [])])).toEqual(['driver']);
  });
  it('someone out of the car is not in one, and three can share', () => {
    expect(ids([m('a', 3, [], { vehicle: null }), m('b', 5, [])])).toEqual(['b']);
    expect(ids([m('a', 9, ['b']), m('b', 5, ['a', 'c']), m('c', 2, ['b'])])).toEqual(['a+b+c']);
  });
  it('ignores people who are paused, still or long out of date', () => {
    expect(ids([m('a', 5000, []), m('b', 5, [], { activity: 'still' }), { ...m('c', 5, []), sharing_paused: true }])).toEqual([]);
  });
  it('works with rows from before this update', () => {
    expect(ids([m('a', 5, [], { vehicle: undefined, riding_with: undefined })])).toEqual(['a']);
  });
  it('trains', () => {
    expect(groupRides([m('a', 5, [], { vehicle: 'train' })], NOW)[0].kind).toBe('train');
    expect(activityOf({ activity: 'driving', is_driving: true, vehicle: 'train' })).toBe('train');
    expect(tripMode({ mode: 'drive', rail: true })).toBe('train');
    expect(tripMode({ mode: 'drive', rail: false })).toBe('drive');
  });
});

describe('train or road', () => {
  const line = (y: number): Pt[] => [{ x: 0, y }, { x: 5000, y }];
  const along = (y: number, n = 12) => Array.from({ length: n }, (_, i) => ({ x: i * 350, y: y + ((i % 3) - 1) * 8 }));
  it('on the line, away from roads', () => expect(classify(along(0), { rail: [line(0)], road: [line(200)] })).toBe('train'));
  it('on the road, away from the line', () => expect(classify(along(200), { rail: [line(0)], road: [line(200)] })).toBe('road'));
  it('a road right beside the line says nothing', () => expect(classify(along(0), { rail: [line(0)], road: [line(20)] })).toBe('unsure'));
  it('nowhere near either says nothing', () => expect(classify(along(1000), { rail: [line(0)], road: [line(200)] })).toBe('unsure'));
});
