/**
 * The Dropbox style's "Quick access" group of the navigation rail, with a
 * "Starred" sub-group that lists the starred items themselves.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Tooltip from '@radix-ui/react-tooltip';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useRailGroupOpen } from '@/features/onedrive-layout/hooks/useRailGroupOpen';
import {
  StarredItemIcon,
  StarredItemPreview,
  StarredItemsSource,
  useStarredItemOpener,
  type StarredItem,
} from '@/features/onedrive-layout/components/StarredItems';
import { ChevronDownIcon, ChevronUpIcon, StarIcon } from '@/features/onedrive-layout/icons';

const QUICK_ACCESS_PANEL_ID = 'rail-quick-access-panel';
const STARRED_LIST_ID = 'rail-starred-list';

/** The starred items, or a short text when there are none. */
const StarredList: FunctionComponent<{
  items: readonly StarredItem[];
  loading: boolean;
  label: string;
  onOpen: (item: StarredItem) => void;
  id?: string;
}> = ({ items, loading, label, onOpen, id }) => {
  const translate = useStyleLabel();
  if (items.length === 0) {
    return (
      <p id={id} className="rail-starred-empty">
        {loading
          ? translate('oneDriveLayout.starredView.loading', 'Loading starred items…')
          : translate('oneDriveLayout.quickAccessStarredEmpty', 'Star files and folders to see them here.')}
      </p>
    );
  }
  return (
    <ul id={id} className="rail-starred-list" aria-label={label}>
      {items.map((item) => (
        <li key={item.uri}>
          <button type="button" className="rail-starred-item" title={item.name} onClick={() => onOpen(item)}>
            <StarredItemIcon item={item} size={20} />
            <span className="rail-starred-item__label">{item.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
};

/**
 * Props of {@link QuickAccessGroup}.
 *
 * @public
 */
export interface QuickAccessGroupProps {
  /** Whether the rail is the wide pane (true) or the icon-only rail. */
  expanded: boolean;
  /** Opens an own folder in My Files. */
  onOpenFolder: (uri: string) => void;
}

/**
 * Renders "Quick access" with its "Starred" sub-group. In the wide pane
 * both headings fold their content away, and the rail remembers that
 * (`useRailGroupOpen`). The list scrolls inside the group once it is
 * longer than about ten items. In the icon-only rail a star button opens
 * the same list in a popover.
 *
 * @public
 */
export const QuickAccessGroup: FunctionComponent<QuickAccessGroupProps> = ({ expanded, onOpenFolder }) => {
  const translate = useStyleLabel();
  const [quickOpen, setQuickOpen] = useRailGroupOpen('quickAccess');
  const [starredOpen, setStarredOpen] = useRailGroupOpen('starred');
  const opener = useStarredItemOpener(onOpenFolder);
  const quickLabel = translate('oneDriveLayout.quickAccess', 'Quick access');
  const starredLabel = translate('oneDriveLayout.starred', 'Starred');

  if (!expanded) {
    return (
      <>
        <Popover.Root>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <Popover.Trigger asChild>
                <button type="button" className="rail-quick-access-toggle" aria-label={starredLabel}>
                  <StarIcon aria-hidden focusable={false} />
                </button>
              </Popover.Trigger>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="right" sideOffset={8} className="rail-tooltip">
                {starredLabel}
                <Tooltip.Arrow className="rail-tooltip__arrow" />
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
          <Popover.Portal>
            <Popover.Content side="right" align="start" sideOffset={8} className="rail-starred-popover" aria-label={starredLabel}>
              <p className="rail-starred-popover__title">{starredLabel}</p>
              <StarredItemsSource>
                {({ items, loading }) => (
                  <StarredList items={items} loading={loading} label={starredLabel} onOpen={opener.open} />
                )}
              </StarredItemsSource>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <StarredItemPreview opener={opener} />
      </>
    );
  }

  return (
    <rail-quick-access>
      <button
        type="button"
        className="rail-browse-header rail-quick-access-header"
        aria-expanded={quickOpen}
        aria-controls={QUICK_ACCESS_PANEL_ID}
        onClick={() => setQuickOpen(!quickOpen)}
      >
        <span className="rail-browse-header__label">{quickLabel}</span>
        {quickOpen ? <ChevronDownIcon aria-hidden focusable={false} /> : <ChevronUpIcon aria-hidden focusable={false} />}
      </button>
      {quickOpen && (
        <div id={QUICK_ACCESS_PANEL_ID} className="rail-quick-access-panel">
          <button
            type="button"
            className="rail-starred-header"
            aria-expanded={starredOpen}
            aria-controls={STARRED_LIST_ID}
            onClick={() => setStarredOpen(!starredOpen)}
          >
            {starredOpen ? <ChevronDownIcon aria-hidden focusable={false} /> : <ChevronUpIcon aria-hidden focusable={false} />}
            <span className="rail-starred-header__label">{starredLabel}</span>
          </button>
          {starredOpen && (
            <StarredItemsSource>
              {({ items, loading }) => (
                <StarredList id={STARRED_LIST_ID} items={items} loading={loading} label={starredLabel} onOpen={opener.open} />
              )}
            </StarredItemsSource>
          )}
        </div>
      )}
      <StarredItemPreview opener={opener} />
    </rail-quick-access>
  );
};
