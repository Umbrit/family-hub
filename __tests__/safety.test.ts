import { addMinutes, daysText, hhmm, isoDate, onceDate, toMinutes } from '@/lib/safety';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

test('times', () => {
  expect(hhmm(545)).toBe('09:05');
  expect(toMinutes('09:05:00')).toBe(545);
  expect(addMinutes(0, -5)).toBe(1435);
  expect(addMinutes(1435, 5)).toBe(0);
});
test('days', () => {
  const now = new Date(2026, 11, 28, 14, 0);
  expect(daysText([5, 1, 2, 3, 4], null)).toBe('Weekdays');
  expect(daysText([6, 7], null)).toBe('Weekends');
  expect(daysText([3, 1], null)).toBe('Mon, Wed');
  expect(daysText([], isoDate(now), now)).toBe('Today only');
});
test('a one-off for a time already gone is for tomorrow', () => {
  const now = new Date(2026, 11, 31, 14, 0);
  expect(onceDate(15 * 60, now)).toBe('2026-12-31');
  expect(onceDate(9 * 60, now)).toBe('2027-01-01');
});
