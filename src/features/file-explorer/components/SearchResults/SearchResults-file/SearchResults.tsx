/**
 * Flat list of search hits rendered in place of the folder browser
 * while the user is actively searching.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { FileCard } from "@/features/file-explorer/components/FileCard";
import { resolveCatalogRowTarget } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTargetContext } from "@/infrastructure/solid/catalogRowTarget";
import type { CatalogEntry } from "@/types";

/**
 * Props for the SearchResults component.
 */
interface SearchResultsProps {
  query: string;
  results: CatalogEntry[];
  catalogUri: string;
  /** What is known about the owner, to check each hit against the rule for catalog rows. */
  rowContext: RowTargetContext;
}

/**
 * Renders the current search result set.
 *
 * @remarks
 * Shows an empty state (with the query interpolated) when `results` is empty.
 * Otherwise renders a pluralized match count (`fileExplorer.searchMatchCount`)
 * followed by one `FileCard` per hit, reusing the existing metadata render.
 * A hit whose row stands for a file gets a card with that row, so that
 * the card's delete and share act only when the container holds that one
 * file. A hit whose row stands for a folder gets the folder's card, as
 * before. A hit whose row stands for nothing of the owner's storage in
 * the app's layout (see `catalogRowTarget`), such as a row of another app
 * for a plain file in a folder, gets no card and so no action; it shows
 * its title and why Solid.drive does not act on it.
 *
 * @public
 */
export const SearchResults: FunctionComponent<SearchResultsProps> = ({
  query,
  results,
  catalogUri,
  rowContext,
}) => {
  const [translate] = useTranslation();

  if (results.length === 0) {
    return (
      <empty-state>
        <empty-state-icon>◌</empty-state-icon>
        <p>{translate("fileExplorer.searchNoResults", { query })}</p>
      </empty-state>
    );
  }

  return (
    <search-results>
      <p className="search-results__count">
        {translate("fileExplorer.searchMatchCount", { count: results.length })}
      </p>
      {results.map((entry) => {
        const result = resolveCatalogRowTarget(entry.uri, rowContext);
        if (result.ok) {
          const catalogRow = result.target.kind === "file" ? entry : undefined;
          return <FileCard key={entry.uri} containerUri={result.target.containerUri} catalogUri={catalogUri} catalogRow={catalogRow} />;
        }
        return (
          <search-result-refused key={entry.uri} role="note">
            <strong>{entry.title || entry.uri}</strong>{" "}
            {translate("catalogRowTarget.detailsNotice", { reason: translate(`catalogRowTarget.${result.problem}`) })}
          </search-result-refused>
        );
      })}
    </search-results>
  );
};
