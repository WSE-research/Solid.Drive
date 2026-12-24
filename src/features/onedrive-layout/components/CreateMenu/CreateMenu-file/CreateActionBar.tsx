/**
 * Action bar on the page-title row: "Upload" and "New folder" as two
 * buttons, for a style whose create placement is `top-bar`. It offers the
 * same two actions as the {@link CreateMenu}, with the same handlers.
 *
 * @packageDocumentation
 */

import { useRef, type ChangeEvent, type FunctionComponent } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';

interface CreateActionBarProps {
  /** "New folder" handler. */
  onNewFolder: () => void;
  /** "Upload" handler, called with the OS-picked files. */
  onFilesPicked: (files: File[]) => void;
}

/**
 * Two buttons, Upload (opens the OS file picker through a hidden input) and
 * New folder.
 *
 * @public
 */
export const CreateActionBar: FunctionComponent<CreateActionBarProps> = ({
  onNewFolder,
  onFilesPicked,
}) => {
  const translate = useStyleLabel();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilesChosen = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) onFilesPicked(files);
  };

  return (
    <action-bar>
      <button
        type="button"
        className="odl-action-button"
        onClick={() => fileInputRef.current?.click()}
      >
        {translate('oneDriveLayout.createMenu.uploadFiles', 'Upload files')}
      </button>
      <button type="button" className="odl-action-button" onClick={onNewFolder}>
        {translate('oneDriveLayout.createMenu.newFolder', 'New folder')}
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={handleFilesChosen}
        aria-hidden
      />
    </action-bar>
  );
};
