/**
 * Filter, search, and sort state for the Home / Recent view. Owns chip
 * selection, query input, the chip set derived from catalog observations,
 * and the recency-ordered visible-entries projection, capped to the
 * {@link RECENT_ENTRIES_LIMIT} most recently modified matches unless the
 * caller asks for all of them.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useState } from 'react';
import {
  deriveChipsFromEntries,
  entryMatchesChipSelection,
  type ChipEntry,
  type FilterChipDef,
} from '@/features/onedrive-layout/components/filters/TypeFilterChips/TypeFilterChips-file/chipCatalog';
import { isFolderEntry } from '@/infrastructure/solid/catalog';
import type { CatalogEntry } from '@/types';

/** Maximum number of rows the Home recent list surfaces. */
const RECENT_ENTRIES_LIMIT = 10;

export interface UseRecentFiltersArgs {
  catalogEntries: readonly CatalogEntry[];
  ownerName: string;
  /**
   * The most matches to return. Leave it out for the 10 most recent (Home's
   * recent list); `null` returns every match (the Recent view).
   */
  limit?: number | null;
}

export interface UseRecentFiltersReturn {
  chips: readonly FilterChipDef[];
  selectedChips: ReadonlySet<string>;
  query: string;
  visibleEntries: readonly CatalogEntry[];
  setQuery: (next: string) => void;
  toggleChip: (chipId: string) => void;
  resetChips: () => void;
}

/**
 * What the type chips see of a catalog entry. A folder row matches the
 * Folder chip only; its folder class would add a second "Folder" chip.
 */
const toChipEntry = (entry: CatalogEntry): ChipEntry => {
  const isFolder = isFolderEntry(entry);
  return {
    conformsTo: isFolder ? undefined : entry.conformsTo,
    mediaType: entry.mediaType,
    name: entry.title,
    isFolder,
  };
};

/**
 * Returns the chip set, current selection, query, and the
 * already-filtered + sorted entries the table should render, capped to
 * {@link RECENT_ENTRIES_LIMIT} rows unless `limit` says otherwise.
 *
 * @public
 */
export function useRecentFilters({
  catalogEntries,
  ownerName,
  limit = RECENT_ENTRIES_LIMIT,
}: UseRecentFiltersArgs): UseRecentFiltersReturn {
  const [selectedChips, setSelectedChips] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [query, setQuery] = useState('');

  const toggleChip = useCallback((chipId: string) => {
    // Single-select to match the SharedView's chip semantics.
    setSelectedChips((current) => {
      if (current.size === 1 && current.has(chipId)) return new Set();
      return new Set([chipId]);
    });
  }, []);

  const resetChips = useCallback(() => setSelectedChips(new Set()), []);

  const chips = useMemo<readonly FilterChipDef[]>(() => {
    const observations: ChipEntry[] = catalogEntries.map(toChipEntry);
    return deriveChipsFromEntries(observations);
  }, [catalogEntries]);

  const visibleEntries = useMemo<readonly CatalogEntry[]>(() => {
    const trimmedQuery = query.trim().toLowerCase();
    const matchesQuery = (entry: { title: string }) =>
      trimmedQuery.length === 0 ||
      entry.title.toLowerCase().includes(trimmedQuery) ||
      ownerName.toLowerCase().includes(trimmedQuery);
    const filtered = catalogEntries.filter((entry) => {
      if (!matchesQuery(entry)) return false;
      return entryMatchesChipSelection(toChipEntry(entry), selectedChips, chips);
    });
    const sorted = [...filtered].sort((left, right) => {
      const leftMs = left.modified ? Date.parse(left.modified) : 0;
      const rightMs = right.modified ? Date.parse(right.modified) : 0;
      return rightMs - leftMs;
    });
    return limit === null ? sorted : sorted.slice(0, limit);
  }, [catalogEntries, query, ownerName, selectedChips, chips, limit]);

  return {
    chips,
    selectedChips,
    query,
    visibleEntries,
    setQuery,
    toggleChip,
    resetChips,
  };
}
