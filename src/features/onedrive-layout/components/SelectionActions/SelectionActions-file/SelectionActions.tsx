/**
 * Page-header action strip for the active selection: Share, Copy link,
 * Delete, Download, Star or Unstar, Move to (stub, #36), Rename (stub,
 * #36). Delete is left out for a selection that must not be deleted
 * (`canDelete`). Star is offered only inside a `StarredProvider`; its
 * words are the style's ("Add to starred", "Favorite", "Star").
 *
 * A {@link ResizeObserver} drives progressive overflow: actions that
 * don't fit inline spill into a kebab dropdown so the strip never
 * wraps. Renders nothing when `selection` is null.
 *
 * @packageDocumentation
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, FunctionComponent, SVGProps } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import {
  ShareIcon,
  LinkIcon,
  DownloadIcon,
  MoveToIcon,
  RenameIcon,
  MoreHorizontalIcon,
  TrashIcon,
  StarIcon,
  UnstarIcon,
} from '@/features/onedrive-layout/icons';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';

interface SelectionActionsProps {
  selection: SelectedResource;
  onShare: () => void;
  onCopyLink: () => void;
  // Moves the selection to the Recycle Bin, falling back to a hard delete
  // when soft-delete's prerequisites (storage root, catalog, owner) aren't
  // resolved yet — see useOneDriveActions.
  onDelete: () => void;
  // False for a selection the Pod or the app needs (the profile folder, the
  // app's own folder, ...): the strip then offers no delete action at all.
  canDelete?: boolean;
  onDownload: () => void;
  onMoveTo: () => void;
  onRename: () => void;
}

interface ActionDef {
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  onClick: () => void;
  stub?: boolean;
  /** Estimated width, when it differs much from {@link ACTION_BUTTON_WIDTH}. */
  width?: number;
}

// Approximate width of a single action button, used to determine how many fit inline.
const ACTION_BUTTON_WIDTH = 110;
const KEBAB_WIDTH = 44;
// The star action's words can be long ("Remove from starred", "Aus
// Favoriten entfernen"), so its width is estimated from its text: an icon
// and padding, and an average width per character.
const ICON_AND_PADDING_WIDTH = 48;
const LABEL_CHARACTER_WIDTH = 7.5;

const widthOf = (action: ActionDef): number => action.width ?? ACTION_BUTTON_WIDTH;

const ActionButton: FunctionComponent<{ action: ActionDef }> = ({ action }) => (
  <button
    type="button"
    className="odl-toolbar-button"
    aria-label={action.label}
    onClick={action.onClick}
    {...(action.stub ? { 'data-stub': 'true' } : {})}
  >
    <action.Icon aria-hidden focusable={false} />
    <span>{action.label}</span>
  </button>
);

/**
 * @public
 */
export const SelectionActions: FunctionComponent<SelectionActionsProps> = ({
  selection,
  onShare,
  onCopyLink,
  onDelete,
  canDelete = true,
  onDownload,
  onMoveTo,
  onRename,
}) => {
  const translate = useStyleLabel();
  const { canStar, isStarred, setStarred } = useStarred();
  const containerRef = useRef<HTMLElement>(null);
  // Render all items inline until the first width measurement is available,
  // then re-render with overflow handling.
  const [containerWidth, setContainerWidth] = useState<number | null>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setContainerWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Always labeled "Move to bin": this component has no way to tell
  // whether useOneDriveActions will end up doing a soft or hard delete.
  const deleteLabel = translate('oneDriveLayout.action.moveToTrash', 'Move to bin');

  // Star sits after the actions that work and before the placeholders, so
  // the placeholders are the first to go to the overflow menu.
  const starUri = selection?.uri;
  const starName = selection?.name ?? '';
  const starrable = !!starUri && canStar(starUri);
  const starred = !!starUri && isStarred(starUri);
  const starText = translate('oneDriveLayout.action.star', 'Add to starred');
  const unstarText = translate('oneDriveLayout.action.unstar', 'Remove from starred');
  const starLabel = starred ? unstarText : starText;
  // Estimated from the longer of both words, so starring never moves the
  // action between the strip and the overflow menu.
  const starWidth = Math.max(
    ACTION_BUTTON_WIDTH,
    Math.ceil(ICON_AND_PADDING_WIDTH + LABEL_CHARACTER_WIDTH * Math.max(starText.length, unstarText.length)),
  );

  const actions = useMemo<ActionDef[]>(
    () => [
      { Icon: ShareIcon,    label: translate('oneDriveLayout.action.share',    'Share'),     onClick: onShare },
      { Icon: LinkIcon,     label: translate('oneDriveLayout.action.link',     'Copy link'), onClick: onCopyLink },
      ...(canDelete ? [{ Icon: TrashIcon, label: deleteLabel, onClick: onDelete }] : []),
      { Icon: DownloadIcon, label: translate('oneDriveLayout.action.download', 'Download'),  onClick: onDownload },
      ...(starrable
        ? [
            {
              Icon: starred ? UnstarIcon : StarIcon,
              label: starLabel,
              onClick: () => void setStarred(starUri, !starred, starName),
              width: starWidth,
            },
          ]
        : []),
      { Icon: MoveToIcon,   label: translate('oneDriveLayout.action.moveTo',   'Move to'),   onClick: onMoveTo,   stub: true },
      { Icon: RenameIcon,   label: translate('oneDriveLayout.action.rename',   'Rename'),    onClick: onRename,   stub: true },
    ],
    [translate, onShare, onCopyLink, deleteLabel, onDelete, canDelete, onDownload, starrable, starred, starLabel, starWidth, starUri, starName, setStarred, onMoveTo, onRename],
  );

  // Reserve KEBAB_WIDTH only when overflow is actually needed, so the
  // strip doesn't ditch a button just to make room for a kebab it
  // wouldn't show.
  const inlineCount = useMemo(() => {
    if (containerWidth === null) return actions.length;
    const fitsAll = containerWidth >= actions.reduce((sum, action) => sum + widthOf(action), 0);
    if (fitsAll) return actions.length;
    const usable = Math.max(0, containerWidth - KEBAB_WIDTH);
    let used = 0;
    let count = 0;
    for (const action of actions) {
      used += widthOf(action);
      if (used > usable) break;
      count += 1;
    }
    return count;
  }, [containerWidth, actions]);

  const inlineActions = actions.slice(0, inlineCount);
  const overflowActions = actions.slice(inlineCount);
  const moreLabel = translate('oneDriveLayout.action.more', 'More actions');

  if (!selection) return null;

  return (
    <selection-actions ref={containerRef}>
      <selection-actions-inline>
        {inlineActions.map((action) => (
          <ActionButton key={action.label} action={action} />
        ))}
      </selection-actions-inline>

      {overflowActions.length > 0 && (
        <selection-actions-kebab>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="odl-selection-kebab"
                aria-label={moreLabel}
                title={moreLabel}
                data-overflow-count={overflowActions.length}
              >
                <MoreHorizontalIcon aria-hidden focusable={false} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={8}
                className="odl-toolbar-menu"
              >
                {overflowActions.map((action) => (
                  <DropdownMenu.Item
                    key={action.label}
                    className="odl-toolbar-menu__item"
                    onSelect={() => action.onClick()}
                    {...(action.stub ? { 'data-stub': 'true' } : {})}
                  >
                    <action.Icon aria-hidden focusable={false} />
                    <span>{action.label}</span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </selection-actions-kebab>
      )}
    </selection-actions>
  );
};
