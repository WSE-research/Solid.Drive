/**
 * The periods under which the Recent view groups its items, as Google
 * Drive's Recent does: Today, Yesterday, Earlier this week, Earlier this
 * month, Earlier this year, Older.
 *
 * @packageDocumentation
 */

/**
 * One period heading of the Recent view, newest first.
 *
 * @public
 */
export type RecentPeriod = 'today' | 'yesterday' | 'thisWeek' | 'thisMonth' | 'thisYear' | 'older';

/**
 * The periods in the order the Recent view lists them.
 *
 * @public
 */
export const RECENT_PERIODS: readonly RecentPeriod[] = ['today', 'yesterday', 'thisWeek', 'thisMonth', 'thisYear', 'older'];

/**
 * Where each period but `older` starts, in the user's local time, newest
 * first. A week starts on Monday. The periods do not overlap: an item
 * belongs to the first period whose start it is not older than. So on a
 * Monday, yesterday is Sunday and "Earlier this week" stays empty; and in a
 * week that began in the previous month, its days before the 1st count as
 * "Earlier this week", not as an earlier month.
 */
function periodStarts(now: Date): ReadonlyArray<readonly [RecentPeriod, number]> {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  // getDay() is 0 on Sunday; the days since the last Monday.
  const sinceMonday = (now.getDay() + 6) % 7;
  // `new Date(y, m, d)` is local midnight, also across a daylight-saving change.
  return [
    ['today', new Date(year, month, day).getTime()],
    ['yesterday', new Date(year, month, day - 1).getTime()],
    ['thisWeek', new Date(year, month, day - sinceMonday).getTime()],
    ['thisMonth', new Date(year, month, 1).getTime()],
    ['thisYear', new Date(year, 0, 1).getTime()],
  ];
}

/**
 * The period of an item modified at `modified` (an ISO date), seen at
 * `now`. A date later than now counts as today; a missing or unreadable
 * date as older.
 *
 * @public
 */
export function recentPeriodOf(modified: string | undefined, now: Date): RecentPeriod {
  const time = modified ? Date.parse(modified) : Number.NaN;
  if (Number.isNaN(time)) return 'older';
  for (const [period, start] of periodStarts(now)) {
    if (time >= start) return period;
  }
  return 'older';
}

/**
 * The items of one period.
 *
 * @public
 */
export interface RecentGroup<T> {
  period: RecentPeriod;
  entries: T[];
}

/**
 * Groups items, already sorted newest first, under their periods, in the
 * order of {@link RECENT_PERIODS}. A period without items is left out; the
 * items keep their order within a period.
 *
 * @public
 */
export function groupByPeriod<T extends { modified?: string }>(entries: readonly T[], now: Date): RecentGroup<T>[] {
  const byPeriod = new Map<RecentPeriod, T[]>();
  for (const entry of entries) {
    const period = recentPeriodOf(entry.modified, now);
    const list = byPeriod.get(period);
    if (list) list.push(entry);
    else byPeriod.set(period, [entry]);
  }
  return RECENT_PERIODS.filter((period) => byPeriod.has(period)).map((period) => ({ period, entries: byPeriod.get(period)! }));
}
