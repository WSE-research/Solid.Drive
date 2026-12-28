/**
 * Header row shared by both the browse-mode table
 * ({@link MyFilesTable}) and the search-mode table
 * ({@link MyFilesSearchTable}). Single source of truth for the column
 * labels so the two tables stay aligned.
 *
 * When `sort` and `onSortChange` are given, the sortable columns render a
 * real button inside the column header. The header carries `aria-sort`
 * (`ascending`, `descending`, or `none`) and only the active column shows
 * the direction arrow. Without them the headers are plain labels, which
 * is what the search table uses because its hits keep relevance order.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import type { SortKey, SortState } from '@/features/onedrive-layout/hooks/useMyFilesSort';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useStylePreference } from '@/features/onedrive-layout/hooks/useThemePreference';
import { columnsForStyle } from './myFilesColumns';

interface MyFilesTableHeadProps {
  sort?: SortState;
  onSortChange?: (next: SortState) => void;
}

/**
 * Renders the table's header row with the localized column labels.
 *
 * @public
 */
export const MyFilesTableHead: FunctionComponent<MyFilesTableHeadProps> = ({
  sort,
  onSortChange,
}) => {
  const translate = useStyleLabel();
  const [style] = useStylePreference();
  return (
    <div className="odl-files-table__head" role="row">
      {columnsForStyle(style).map((column) => {
        const label = translate(column.i18nKey, column.fallbackLabel);
        // The button's name is the column label alone: screen readers repeat
        // the column header name for every cell, and aria-sort on the header
        // already announces the sort state.
        if (!column.sortable || !sort || !onSortChange) {
          return (
            <div key={column.id} role="columnheader">
              {label}
            </div>
          );
        }
        // Only sortable columns reach this point, and every one has a sort key of the same name.
        const sortKey = column.id as SortKey;
        const active = sort.key === sortKey;
        const ariaSort = active
          ? sort.direction === 'asc' ? 'ascending' : 'descending'
          : 'none';
        return (
          <div key={column.id} role="columnheader" aria-sort={ariaSort}>
            <button
              type="button"
              className="odl-files-table__sort"
              onClick={() =>
                onSortChange({
                  key: sortKey,
                  direction: active && sort.direction === 'asc' ? 'desc' : 'asc',
                })
              }
            >
              <span>{label}</span>
              {active && (
                <svg
                  className="odl-files-table__sort-arrow"
                  data-direction={sort.direction}
                  viewBox="0 0 16 16"
                  width="12"
                  height="12"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path
                    d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
};
