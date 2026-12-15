/**
 * The notice a file list shows when the catalog of the user's files cannot
 * be used as it is.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import type { CatalogReadFailure } from "@/infrastructure/solid/catalog";

interface CatalogProblemNoticeProps {
  /** What is wrong with the catalog, or null when nothing is. */
  problem: CatalogReadFailure | null;
  /** The catalog's address, named in the notice so the owner can find the document. */
  catalogUri: string | undefined;
}

/**
 * Says that the catalog could not be loaded, is damaged, or that the
 * document at its address is not a Solid.Drive catalog (`fileExplorer.catalogProblem.*`).
 * Renders nothing when there is no problem.
 *
 * @public
 */
export const CatalogProblemNotice: FunctionComponent<CatalogProblemNoticeProps> = ({ problem, catalogUri }) => {
  const [translate] = useTranslation();
  if (!problem) return null;
  return (
    <p className="catalog-problem-notice" role="alert" data-problem={problem}>
      {translate(`fileExplorer.catalogProblem.${problem}`, { catalog: catalogUri ?? "" })}
    </p>
  );
};
