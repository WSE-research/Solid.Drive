/**
 * Hook reading and writing the active view via the ?view= URL query param.
 * Uses URLSearchParams + history.replaceState (no router dependency) and
 * subscribes to popstate so back/forward navigation works.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useState } from 'react';
import type { Style } from '@/features/onedrive-layout/hooks/useThemePreference';

/**
 * Identifier for one of the OneDriveLayout views, matching the rail icons.
 *
 * `'recent'` is Home in every style: its id predates the separate Recent
 * view and stays, so a bookmarked `?view=recent` still opens Home.
 * `'recently-changed'` is the Recent view of the styles whose product has
 * one (see {@link hasSeparateRecent}).
 */
export type ViewId =
  | 'recent'
  | 'recently-changed'
  | 'my-files'
  | 'shared'
  | 'starred'
  | 'requests'
  | 'people'
  | 'trash';

const VIEW_IDS: readonly ViewId[] = [
  'recent',
  'recently-changed',
  'my-files',
  'shared',
  'starred',
  'requests',
  'people',
  'trash',
] as const;

const DEFAULT_VIEW: ViewId = 'recent';
const CHANGE_EVENT = 'solid-drive:view-changed';

/**
 * Query parameter naming the folder a contact shares that the Shared view
 * shows (`?view=shared&shared-folder=<address>`).
 *
 * @public
 */
export const SHARED_FOLDER_PARAM = 'shared-folder';

const isViewId = (value: unknown): value is ViewId =>
  typeof value === 'string' && (VIEW_IDS as readonly string[]).includes(value);

const readViewFromUrl = (): ViewId => {
  const raw = new URLSearchParams(window.location.search).get('view');
  return isViewId(raw) ? raw : DEFAULT_VIEW;
};

/**
 * Returns the active view id and a setter that writes ?view= to the URL.
 *
 * Multiple hook instances stay in sync: every setter dispatches a custom
 * event that all live instances listen for, so flipping the view from
 * one component such as NavRail immediately re-renders every other
 * component reading it, like OneDriveLayout's main panel. This is
 * necessary because `history.replaceState` does NOT fire `popstate` on
 * the same tab.
 *
 * @public
 */
export const useViewParam = (): readonly [ViewId, (next: ViewId) => void] => {
  const [view, setView] = useState<ViewId>(readViewFromUrl);

  useEffect(() => {
    const sync = () => setView(readViewFromUrl());
    window.addEventListener('popstate', sync);
    window.addEventListener(CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(CHANGE_EVENT, sync);
    };
  }, []);

  const update = useCallback((next: ViewId) => {
    setView(next);
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    // A view is opened at its top: a folder the Shared view showed is left.
    url.searchParams.delete(SHARED_FOLDER_PARAM);
    window.history.replaceState({}, '', url);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  }, []);

  return [view, update] as const;
};

const readSharedFolderFromUrl = (): string | null => {
  const raw = new URLSearchParams(window.location.search).get(SHARED_FOLDER_PARAM);
  return raw && /^https?:\/\//i.test(raw) ? raw : null;
};

/**
 * Returns the folder a contact shares that the Shared view shows, or null
 * for the view's top, and a setter that writes `?shared-folder=` to the URL.
 *
 * @remarks
 * Kept in the URL like the view itself, so that Home and the starred lists
 * can open a contact's folder in the Shared view, and a reload stays in it.
 * Only an http(s) address is taken. The address only picks which rows of
 * the contacts' catalogs are shown (those whose parent it is); nothing is
 * requested from it. Changing the view ({@link useViewParam}) leaves the
 * folder, so call this setter after it.
 *
 * @public
 */
export const useSharedFolderParam = (): readonly [string | null, (next: string | null) => void] => {
  const [folder, setFolder] = useState<string | null>(readSharedFolderFromUrl);

  useEffect(() => {
    const sync = () => setFolder(readSharedFolderFromUrl());
    window.addEventListener('popstate', sync);
    window.addEventListener(CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(CHANGE_EVENT, sync);
    };
  }, []);

  const update = useCallback((next: string | null) => {
    setFolder(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set(SHARED_FOLDER_PARAM, next);
    else url.searchParams.delete(SHARED_FOLDER_PARAM);
    window.history.replaceState({}, '', url);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  }, []);

  return [folder, update] as const;
};

/**
 * Whether the style's product has a Recent destination of its own next to
 * Home. Only Google Drive has one: there Home is an overview and Recent
 * lists every recently changed item. In the other styles Home is the
 * recent list itself.
 *
 * @public
 */
export const hasSeparateRecent = (style: Style): boolean => style === 'gdrive';

/**
 * The view a style shows for `view`. The Dropbox style has no Starred
 * destination (its starred items are a group in the sidebar), so a
 * `?view=starred` there shows Home. Only the styles with a separate
 * Recent destination ({@link hasSeparateRecent}) show
 * `?view=recently-changed`; the others show Home, which is their recent
 * list. Every other view is shown as it is.
 *
 * @public
 */
export const viewForStyle = (view: ViewId, style: Style): ViewId => {
  if (view === 'starred' && style === 'dropbox') return 'recent';
  if (view === 'recently-changed' && !hasSeparateRecent(style)) return 'recent';
  return view;
};
