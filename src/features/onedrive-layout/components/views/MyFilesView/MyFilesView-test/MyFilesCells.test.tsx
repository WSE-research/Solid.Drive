import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createInstance, type i18n as I18n } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import enLocale from '@/app/locales/en.json';
import deLocale from '@/app/locales/de.json';
import { MyFilesCells } from '../MyFilesView-file/MyFilesCells';
import { MyFilesTableHead } from '../MyFilesView-file/MyFilesTableHead';

const auth = vi.hoisted(() => ({
  webId: 'https://pod.example/profile/card#me' as string | undefined,
  img: undefined as string | undefined,
}));

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: auth.webId } }),
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: () => (auth.webId ? { name: 'Ada Lovelace', img: auth.img } : undefined),
}));

const makeI18n = async (lng: 'en' | 'de'): Promise<I18n> => {
  const instance = createInstance();
  await instance.use(initReactI18next).init({
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: { en: { translation: enLocale }, de: { translation: deLocale } },
  });
  return instance;
};

const renderWith = async (ui: React.ReactElement, lng: 'en' | 'de' = 'en') => {
  const i18n = await makeI18n(lng);
  return render(
    <I18nextProvider i18n={i18n}>
      <div role="table">{ui}</div>
    </I18nextProvider>,
  );
};

const row = (cells = { modified: '1 Jan 2026', size: '2 KB', sharing: <span>sharing-marker</span> }) => (
  <div role="row">
    <MyFilesCells cells={cells} />
  </div>
);

beforeEach(() => {
  localStorage.clear();
  auth.webId = 'https://pod.example/profile/card#me';
  auth.img = undefined;
});

describe('MyFilesCells', () => {
  it('shows Owner, Date modified and File size for Google Drive, with "me" and no Sharing', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(row());
    const cells = screen.getAllByRole('cell');
    expect(cells).toHaveLength(3);
    expect(within(cells[0]).getByText('me')).toBeInTheDocument();
    expect(cells[1]).toHaveTextContent('1 Jan 2026');
    expect(cells[2]).toHaveTextContent('2 KB');
    expect(screen.queryByText('sharing-marker')).toBeNull();
  });

  it('shows the initial of the signed-in user next to "me" when there is no picture', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const { container } = await renderWith(row());
    expect(container.querySelector('.odl-owner .avatar')).toHaveTextContent('A');
  });

  it('shows the profile picture when the profile has one', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    auth.img = 'https://pod.example/me.png';
    const { container } = await renderWith(row());
    expect(container.querySelector('.odl-owner img.avatar')).toHaveAttribute('src', 'https://pod.example/me.png');
  });

  it('still shows "me" before a profile is known', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    auth.webId = undefined;
    await renderWith(row());
    expect(screen.getByText('me')).toBeInTheDocument();
  });

  it('says "ich" in German', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(row(), 'de');
    expect(screen.getByText('ich')).toBeInTheDocument();
  });

  it.each(['onedrive', 'dropbox'] as const)('keeps Modified, File size and Sharing for %s', async (style) => {
    localStorage.setItem('solid-drive.style', style);
    await renderWith(row());
    const cells = screen.getAllByRole('cell');
    expect(cells.map((cell) => cell.textContent)).toEqual(['1 Jan 2026', '2 KB', 'sharing-marker']);
    expect(screen.queryByText('me')).toBeNull();
  });
});

describe('MyFilesTableHead per style', () => {
  const headers = () => screen.getAllByRole('columnheader').map((header) => header.textContent);

  it('lists Name, Owner, Date modified, File size for Google Drive', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(<MyFilesTableHead />);
    expect(headers()).toEqual(['Name', 'Owner', 'Date modified', 'File size']);
  });

  it('lists Name, Eigentümer, Änderungsdatum, Dateigröße for Google Drive in German', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(<MyFilesTableHead />, 'de');
    expect(headers()).toEqual(['Name', 'Eigentümer', 'Änderungsdatum', 'Dateigröße']);
  });

  it('lists Name, Modified, File size, Sharing for OneDrive', async () => {
    localStorage.setItem('solid-drive.style', 'onedrive');
    await renderWith(<MyFilesTableHead />);
    expect(headers()).toEqual(['Name', 'Modified', 'File size', 'Sharing']);
  });

  it('lists Name, Modified, Size, Access for Dropbox', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    await renderWith(<MyFilesTableHead />);
    expect(headers()).toEqual(['Name', 'Modified', 'Size', 'Access']);
  });

  it('lists Name, Zuletzt geändert, Größe, Zugriff for Dropbox in German', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    await renderWith(<MyFilesTableHead />, 'de');
    expect(headers()).toEqual(['Name', 'Zuletzt geändert', 'Größe', 'Zugriff']);
  });

  it('puts the sort button on the sorted Google Drive column and none on Owner', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderWith(<MyFilesTableHead sort={{ key: 'modified', direction: 'desc' }} onSortChange={vi.fn()} />);
    expect(screen.getByRole('columnheader', { name: 'Date modified' })).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('columnheader', { name: 'Owner' })).not.toHaveAttribute('aria-sort');
    expect(screen.queryByRole('button', { name: 'Owner' })).toBeNull();
  });
});
