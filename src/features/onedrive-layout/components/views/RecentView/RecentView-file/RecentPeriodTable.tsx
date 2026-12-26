/**
 * The table of the Recent view in the Google Drive style: every item,
 * newest first, under period headings (Today, Yesterday, Earlier this
 * week, ...), shown 50 rows at a time. More rows are added while the user
 * scrolls to the end of the list; where the browser cannot tell that, a
 * "Show more" button adds them.
 *
 * @packageDocumentation
 */

import { useEffect, useRef } from 'react';
import type { FunctionComponent } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import type { CatalogEntry } from '@/types';
import { RecentRow } from './RecentFilesTable';
import { groupByPeriod, type RecentPeriod } from './recentPeriods';

/** The English heading of each period, used when no translation is loaded. */
const PERIOD_FALLBACK: Readonly<Record<RecentPeriod, string>> = {
  today: 'Today',
  yesterday: 'Yesterday',
  thisWeek: 'Earlier this week',
  thisMonth: 'Earlier this month',
  thisYear: 'Earlier this year',
  older: 'Older',
};

/**
 * How many rows the Recent view adds at a time.
 *
 * @public
 */
export const RECENT_PAGE_SIZE = 50;

interface MoreRowsProps {
  /** How many rows are shown; a new step watches the end of the list again. */
  shown: number;
  onShowMore: () => void;
}

/**
 * Adds the next rows once the end of the list scrolls into view, through
 * an `IntersectionObserver` on an empty element after the last row. Where
 * there is no observer (an old browser, jsdom) a "Show more" button does it.
 */
const MoreRows: FunctionComponent<MoreRowsProps> = ({ shown, onShowMore }) => {
  const translate = useStyleLabel();
  const sentinel = useRef<HTMLElement>(null);
  const canObserve = typeof IntersectionObserver !== 'undefined';

  useEffect(() => {
    const target = sentinel.current;
    if (!canObserve || !target) return;
    // A new observer for every step: it reports at once whether the end is
    // still in view, so a tall window fills up without a scroll.
    const observer = new IntersectionObserver((records) => {
      if (!records.some((record) => record.isIntersecting)) return;
      observer.disconnect();
      onShowMore();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [canObserve, onShowMore, shown]);

  if (!canObserve) {
    return (
      <button type="button" className="odl-recent-more" onClick={onShowMore}>
        {translate('oneDriveLayout.recentView.showMore', 'Show more')}
      </button>
    );
  }
  return <recent-files-sentinel ref={sentinel} aria-hidden="true" />;
};

/**
 * Props for {@link RecentPeriodTable}.
 *
 * @public
 */
export interface RecentPeriodTableProps {
  /** Every item to list, already filtered and sorted newest first. */
  entries: readonly CatalogEntry[];
  /** How many of them are shown; the rest come with {@link RecentPeriodTableProps.onShowMore}. */
  shown: number;
  onShowMore: () => void;
  ownerName: string;
  onOpen: (entry: CatalogEntry) => void;
  /** The moment the periods are counted from. */
  now: Date;
}

/**
 * Renders the column headers, one heading per period that has items, the
 * rows under it, and the trigger for the next rows.
 *
 * @public
 */
export const RecentPeriodTable: FunctionComponent<RecentPeriodTableProps> = ({
  entries,
  shown,
  onShowMore,
  ownerName,
  onOpen,
  now,
}) => {
  const translate = useStyleLabel();
  const groups = groupByPeriod(entries.slice(0, shown), now);

  return (
    <recent-files-table data-grouped="true">
      <recent-files-head>
        <recent-files-cell>
          <span className="odl-recent-head__label">{translate('oneDriveLayout.column.name', 'Name')}</span>
        </recent-files-cell>
        <recent-files-cell>
          {/* The column holds the date of the last change, so it says so. */}
          <span className="odl-recent-head__label">{translate('oneDriveLayout.column.modified', 'Modified')}</span>
        </recent-files-cell>
        <recent-files-cell>
          <span className="odl-recent-head__label">{translate('oneDriveLayout.column.owner', 'Owner')}</span>
        </recent-files-cell>
      </recent-files-head>
      <recent-files-body>
        {groups.map(({ period, entries: rows }) => (
          <recent-files-group key={period} data-period={period}>
            <h3 className="odl-recent-group__heading">{translate(`oneDriveLayout.recentView.period.${period}`, PERIOD_FALLBACK[period])}</h3>
            {rows.map((entry) => (
              <RecentRow key={entry.uri} entry={entry} ownerName={ownerName} onOpen={onOpen} />
            ))}
          </recent-files-group>
        ))}
      </recent-files-body>
      {shown < entries.length && <MoreRows shown={shown} onShowMore={onShowMore} />}
    </recent-files-table>
  );
};
