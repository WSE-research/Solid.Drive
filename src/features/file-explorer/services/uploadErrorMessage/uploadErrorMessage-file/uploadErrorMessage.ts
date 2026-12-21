/**
 * Turns the errors an upload can end with into messages for the person.
 *
 * @packageDocumentation
 */

import type { TFunction } from "i18next";
import { ResourceExistsError } from "@/infrastructure/solid/conditionalWrite";
import { InvalidResourceNameError } from "@/infrastructure/solid/resourceName";

/** The file an upload was for, as the person knows it. */
export interface UploadTarget {
  fileName: string;
  folderLabel: string;
}

/**
 * Returns the translated message for an upload error the app knows how to
 * explain, or undefined for any other error.
 *
 * @public
 */
export function knownUploadErrorMessage(error: unknown, target: UploadTarget, translate: TFunction): string | undefined {
  if (error instanceof ResourceExistsError) {
    return translate("fileExplorer.uploadDuplicate", { name: target.fileName, folder: target.folderLabel });
  }
  if (error instanceof InvalidResourceNameError) return translate(`fileExplorer.nameProblem.${error.problem}`);
  return undefined;
}
