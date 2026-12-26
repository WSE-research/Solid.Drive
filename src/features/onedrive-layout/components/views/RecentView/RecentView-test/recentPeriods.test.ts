import { describe, it, expect } from 'vitest';
import { RECENT_PERIODS, groupByPeriod, recentPeriodOf } from '../RecentView-file/recentPeriods';

/** A local date and time, as the user's clock shows it. */
const local = (year: number, month: number, day: number, hour = 12, minute = 0): Date =>
  new Date(year, month - 1, day, hour, minute);
const iso = (date: Date): string => date.toISOString();

describe('recentPeriodOf', () => {
  // Wednesday, 23 December 2026, 15:00 local time; the week began on Monday the 21st.
  const now = local(2026, 12, 23, 15);

  it.each([
    ['just now', local(2026, 12, 23, 14, 59), 'today'],
    ['at midnight this morning', local(2026, 12, 23, 0, 0), 'today'],
    ['one minute before midnight', local(2026, 12, 22, 23, 59), 'yesterday'],
    ['yesterday morning', local(2026, 12, 22, 0, 0), 'yesterday'],
    ['on Monday of this week', local(2026, 12, 21, 9), 'thisWeek'],
    ['on Sunday of the week before', local(2026, 12, 20, 22), 'thisMonth'],
    ['on the 1st of the month', local(2026, 12, 1, 0, 0), 'thisMonth'],
    ['the day before the 1st', local(2026, 11, 30, 23, 59), 'thisYear'],
    ['on 1 January', local(2026, 1, 1, 0, 0), 'thisYear'],
    ['last year', local(2025, 12, 31, 23, 59), 'older'],
  ] as const)('puts an item changed %s under %s', (_when, modified, period) => {
    expect(recentPeriodOf(iso(modified), now)).toBe(period);
  });

  it('counts a date after now as today', () => {
    expect(recentPeriodOf(iso(local(2026, 12, 24, 9)), now)).toBe('today');
  });

  it.each([undefined, '', 'not a date'])('counts a missing or unreadable date (%s) as older', (modified) => {
    expect(recentPeriodOf(modified, now)).toBe('older');
  });

  it('starts the week on Monday: on a Monday, yesterday is Sunday and nothing is earlier this week', () => {
    const monday = local(2026, 12, 21, 10);
    expect(recentPeriodOf(iso(local(2026, 12, 20, 10)), monday)).toBe('yesterday');
    expect(recentPeriodOf(iso(local(2026, 12, 19, 10)), monday)).toBe('thisMonth');
  });

  it('on a Sunday, counts the Monday six days before as this week', () => {
    const sunday = local(2026, 12, 20, 10);
    expect(recentPeriodOf(iso(local(2026, 12, 14, 0, 0)), sunday)).toBe('thisWeek');
    expect(recentPeriodOf(iso(local(2026, 12, 13, 23, 59)), sunday)).toBe('thisMonth');
  });

  it('counts the days of a week that began in the previous month as this week', () => {
    // Wednesday, 2 December 2026; the week began on Monday, 30 November.
    const wednesday = local(2026, 12, 2, 10);
    expect(recentPeriodOf(iso(local(2026, 11, 30, 8)), wednesday)).toBe('thisWeek');
    expect(recentPeriodOf(iso(local(2026, 11, 29, 8)), wednesday)).toBe('thisYear');
  });

  it('on 1 January, counts the days of this week in last year as this week, and the days before as older', () => {
    // Friday, 1 January 2027; the week began on Monday, 28 December 2026.
    const newYear = local(2027, 1, 1, 10);
    expect(recentPeriodOf(iso(local(2026, 12, 31, 10)), newYear)).toBe('yesterday');
    expect(recentPeriodOf(iso(local(2026, 12, 28, 10)), newYear)).toBe('thisWeek');
    expect(recentPeriodOf(iso(local(2026, 12, 27, 10)), newYear)).toBe('older');
  });
});

describe('groupByPeriod', () => {
  const now = local(2026, 12, 23, 15);
  const item = (name: string, modified: Date | undefined) => ({ name, modified: modified && iso(modified) });

  it('groups items under the periods in their order, and leaves out empty periods', () => {
    const groups = groupByPeriod(
      [
        item('a', local(2026, 12, 23, 14)),
        item('b', local(2026, 12, 23, 9)),
        item('c', local(2026, 12, 21, 9)),
        item('d', local(2025, 5, 1)),
        item('e', undefined),
      ],
      now,
    );
    expect(groups.map((group) => group.period)).toEqual(['today', 'thisWeek', 'older']);
    expect(groups.map((group) => group.entries.map((entry) => entry.name))).toEqual([['a', 'b'], ['c'], ['d', 'e']]);
  });

  it('gives no group for no items', () => {
    expect(groupByPeriod([], now)).toEqual([]);
  });

  it('knows six periods, newest first', () => {
    expect(RECENT_PERIODS).toEqual(['today', 'yesterday', 'thisWeek', 'thisMonth', 'thisYear', 'older']);
  });
});
