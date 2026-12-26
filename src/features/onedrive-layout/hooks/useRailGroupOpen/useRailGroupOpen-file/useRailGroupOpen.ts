/**
 * Hook for reading and persisting whether a collapsible group of the
 * navigation rail is open, such as the Dropbox style's "Quick access".
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useState } from 'react';

const STORAGE_PREFIX = 'solid-drive.railGroupOpen.';
const CHANGE_EVENT = 'solid-drive:rail-group-open-changed';

const readFromStorage = (groupId: string, defaultOpen: boolean): boolean => {
  try {
    const stored = window.localStorage.getItem(`${STORAGE_PREFIX}${groupId}`);
    if (stored === 'true') return true;
    if (stored === 'false') return false;
    return defaultOpen;
  } catch {
    return defaultOpen;
  }
};

/**
 * Returns `[open, setOpen]` for the rail group `groupId`, persisted in
 * `localStorage` under `solid-drive.railGroupOpen.<groupId>`. Live
 * instances stay in sync through a custom event and the cross-tab
 * `storage` event, like `useNavRailExpanded`.
 *
 * @param groupId - Names the group, for example `quickAccess`.
 * @param defaultOpen - Whether the group is open before the user chose.
 *
 * @public
 */
export const useRailGroupOpen = (groupId: string, defaultOpen = true): readonly [boolean, (next: boolean) => void] => {
  const [open, setOpenState] = useState<boolean>(() => readFromStorage(groupId, defaultOpen));

  useEffect(() => {
    const sync = () => setOpenState(readFromStorage(groupId, defaultOpen));
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [groupId, defaultOpen]);

  const setOpen = useCallback(
    (next: boolean) => {
      let persisted = true;
      try {
        window.localStorage.setItem(`${STORAGE_PREFIX}${groupId}`, String(next));
      } catch {
        persisted = false;
      }
      setOpenState(next);
      if (persisted) window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    },
    [groupId],
  );

  return [open, setOpen] as const;
};
