/**
 * Inline-editable description input for the DetailPanel. On blur or
 * Enter it saves the description into the file's catalog row
 * (`dcterms:description`), where the panel reads it, and then into the
 * file's own `index.ttl` (`schema:description`), but only when the file's
 * container holds that one file: a folder of another app that has an
 * `index.ttl` keeps that document as it is. Surfaces failures via the
 * notification context.
 *
 * @packageDocumentation
 */

import { useCallback, useRef, useState } from 'react';
import type { ChangeEvent, FunctionComponent, KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLdo, useSolidAuth } from '@ldo/solid-react';
import { setCatalogEntryDescription } from '@/infrastructure/solid/catalog';
import { containerHoldsOnlyTheFile } from '@/infrastructure/solid/catalogRowTarget';
import { setFileDescription } from '@/infrastructure/solid/fileMetadata';
import { isSolidLeaf } from '@/infrastructure/solid/resourceGuards';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { notifyCatalogChanged } from '@/shared/hooks/useCatalogVersion';

interface EditableDescriptionProps {
  /** The file's `index.ttl` */
  metadataUri: string;
  /** The file's own container, which `metadataUri` lies in */
  containerUri: string;
  /** The catalog the panel reads the file's row from; undefined while it is not known */
  catalogUri: string | undefined;
  /** IRI of the file's row in that catalog; undefined when the file has none */
  catalogEntryUri: string | undefined;
  /** The description the file's row holds */
  initial: string | undefined;
  onSaved?: () => void;
}

/**
 * Renders the file's description as an inline-editable input.
 *
 * @remarks
 * One editor per file: selecting another file mounts a new editor, so
 * neither text typed for one file nor the outcome of its save can reach
 * the field of another.
 *
 * @public
 */
export const EditableDescription: FunctionComponent<EditableDescriptionProps> = (props) => (
  <DescriptionEditor key={props.metadataUri} {...props} />
);

const DescriptionEditor: FunctionComponent<EditableDescriptionProps> = ({
  metadataUri,
  containerUri,
  catalogUri,
  catalogEntryUri,
  initial,
  onSaved,
}) => {
  const [translate] = useTranslation();
  const { getResource } = useLdo();
  const { fetch: solidFetch } = useSolidAuth();
  const { showError } = useNotifications();

  const initialValue = initial ?? '';
  const [value, setValue] = useState(initialValue);
  const [isSaving, setIsSaving] = useState(false);

  // Show the stored description when it changes (the catalog is read
  // again after a save, here or in another tab), unless the field holds
  // text the user has not saved yet.
  // https://react.dev/reference/react/useState#storing-information-from-previous-renders
  const [shownInitial, setShownInitial] = useState(initialValue);
  if (shownInitial !== initialValue) {
    setShownInitial(initialValue);
    if (value === shownInitial) setValue(initialValue);
  }

  const placeholder = translate(
    'oneDriveLayout.details.addDescription',
    'Add a description…',
  );
  const savingLabel = translate('oneDriveLayout.details.saving', 'Saving…');
  const errorLabel = translate(
    'oneDriveLayout.details.saveError',
    'Could not save description',
  );
  const fileMetadataErrorLabel = translate(
    'oneDriveLayout.details.saveFileMetadataError',
    "Description saved, but the file's own metadata could not be updated",
  );

  // Blocks a second save while one is still running. A ref updates at
  // once; state would only update on the next render.
  const isCommitInFlight = useRef(false);

  const persist = useCallback(async () => {
    if (value === initialValue || isCommitInFlight.current) return;
    isCommitInFlight.current = true;
    setIsSaving(true);
    const description = value.trim();
    try {
      // The catalog row first: the panel, sharing, the Recycle Bin, and
      // Solid.Sync read the description there. If the row cannot be
      // written, nothing is.
      let rowSaved = false;
      if (catalogUri && catalogEntryUri) {
        rowSaved = await setCatalogEntryDescription({
          catalogUri,
          instanceUri: catalogEntryUri,
          description,
          fetch: solidFetch,
        }).then(
          (result) => result.updated,
          () => false,
        );
        if (rowSaved) notifyCatalogChanged(catalogUri);
      }
      if (!rowSaved) {
        showError(errorLabel);
        setValue(initialValue);
        return;
      }

      // Then the file's own description, so the two agree. A row
      // `private/index.ttl` names the whole folder `private/`, whose
      // `index.ttl` belongs to another app: it is written only when the
      // listing shows one file, and left as it is when it shows more or
      // cannot be read.
      try {
        const isOneFile = await containerHoldsOnlyTheFile(
          { kind: 'file', rowUri: metadataUri, containerUri, metadataUri },
          solidFetch,
        );
        if (!isOneFile) {
          onSaved?.();
          return;
        }
        await setFileDescription({ metadataUri, description, fetch: solidFetch });
        // The classic layout's file card reads index.ttl through LDO;
        // reload LDO's copy if it holds one, so it does not show the old text.
        const cachedIndex = getResource(metadataUri);
        if (isSolidLeaf(cachedIndex) && cachedIndex.isFetched()) void cachedIndex.read();
      } catch {
        showError(fileMetadataErrorLabel);
      }
      onSaved?.();
    } finally {
      isCommitInFlight.current = false;
      setIsSaving(false);
    }
  }, [
    value,
    initialValue,
    metadataUri,
    containerUri,
    catalogUri,
    catalogEntryUri,
    solidFetch,
    getResource,
    showError,
    errorLabel,
    fileMetadataErrorLabel,
    onSaved,
  ]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) =>
    setValue(event.target.value);
  const handleBlur = () => void persist();
  // Enter leaves the field, and the blur handler saves. That way one
  // edit is saved once, not once for Enter and again for the blur.
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return (
    <editable-description>
      <input
        type="text"
        className="odl-editable-description__input"
        placeholder={placeholder}
        value={value}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        disabled={isSaving}
      />
      {isSaving && (
        <span className="odl-editable-description__saving">{savingLabel}</span>
      )}
    </editable-description>
  );
};
