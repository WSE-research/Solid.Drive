import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createInstance, type i18n as I18n } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { NavRail } from '../NavRail-file/NavRail';
import { CreateMenu } from '@/features/onedrive-layout/components/CreateMenu';
import { TrashTable } from '@/features/onedrive-layout/components/views/TrashView/TrashView-file/TrashTable';
import { MyFilesTableHead } from '@/features/onedrive-layout/components/views/MyFilesView/MyFilesView-file/MyFilesTableHead';

const makeI18n = async (): Promise<I18n> => {
  const instance = createInstance();
  await instance.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: {
      en: {
        translation: {
          oneDriveLayout: {
            create: 'Create',
            createOrUpload: 'Create or upload',
            myFiles: 'My Files',
            trash: 'Recycle bin',
            column: { name: 'Name', modified: 'Modified', size: 'File size', sharing: 'Sharing' },
            trashView: { empty: 'Recycle bin is empty' },
            styleLabels: {
              gdrive: {
                createOrUpload: 'New',
                myFiles: 'My Drive',
                trash: 'Trash',
                column: { modified: 'Last modified' },
                trashView: { empty: 'Trash is empty' },
              },
            },
          },
        },
      },
    },
  });
  return instance;
};

const renderWith = async (ui: React.ReactElement) => {
  const i18n = await makeI18n();
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
};

describe('NavRail with style-specific labels', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('shows the override for the active style in the nav item and the create button', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(<NavRail accountName="A" onNewFolder={() => undefined} onFilesPicked={() => undefined} />);
    expect(screen.getByRole('button', { name: 'My Drive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trash' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'My Files' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create or upload' })).toBeNull();
  });

  it('keeps the default words for another style', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    await renderWith(<NavRail accountName="A" onNewFolder={() => undefined} onFilesPicked={() => undefined} />);
    expect(screen.getByRole('button', { name: 'My Files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recycle bin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create or upload' })).toBeInTheDocument();
  });

  it('applies the override to the disabled create button too', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(<NavRail accountName="A" />);
    expect(screen.getByRole('button', { name: 'New' })).toBeDisabled();
  });
});

describe('Other OneDrive layout parts with style-specific labels', () => {
  beforeEach(() => localStorage.clear());

  it('renames the create menu trigger by style', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const { unmount } = await renderWith(
      <CreateMenu expanded onNewFolder={() => undefined} onFilesPicked={() => undefined} />,
    );
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
    unmount();
    localStorage.setItem('solid-drive.style', 'onedrive');
    await renderWith(<CreateMenu expanded onNewFolder={() => undefined} onFilesPicked={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Create or upload' })).toBeInTheDocument();
  });

  it('renames a My Files column header by style and keeps the others', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const { unmount } = await renderWith(<MyFilesTableHead />);
    expect(screen.getByRole('columnheader', { name: 'Last modified' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
    unmount();
    localStorage.setItem('solid-drive.style', 'dropbox');
    await renderWith(<MyFilesTableHead />);
    expect(screen.getByRole('columnheader', { name: 'Modified' })).toBeInTheDocument();
  });

  it('renames the empty state of the Recycle bin by style', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(<TrashTable entries={[]} onRestore={() => undefined} onPurge={() => undefined} busyContainerUri={undefined} />);
    expect(screen.getByText('Trash is empty')).toBeInTheDocument();
  });
});
