import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import enLocale from '@/app/locales/en.json';
import deLocale from '@/app/locales/de.json';
import type { CatalogEntry } from '@/types';
import { RecentFilesTable } from '../RecentView-file/RecentFilesTable';

const entry: CatalogEntry = {
  uri: 'https://owner.example/my-solid-app/notes/index.ttl',
  conformsTo: 'http://schema.org/DigitalDocument',
  title: 'Notes.docx',
  description: '',
  modified: '2026-04-22T10:00:00Z',
  publisher: 'https://owner.example/profile/card#me',
  mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  byteSize: 1024,
  accessURL: '',
};

const renderTable = async (lng: 'en' | 'de') => {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: { en: { translation: enLocale }, de: { translation: deLocale } },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <RecentFilesTable entries={[entry]} ownerName="Alice" onOpen={() => undefined} />
    </I18nextProvider>,
  );
};

const headings = (container: HTMLElement) =>
  [...container.querySelectorAll('.odl-recent-head__label')].map((label) => label.textContent);

beforeEach(() => {
  localStorage.clear();
});

describe('the date column of Home in the OneDrive and Dropbox styles', () => {
  // The column shows when an item was last changed, so it carries the
  // style's word for that, the same word as the date column of My files.
  it.each([
    ['onedrive', 'en', ['Name', 'Modified', 'Owner']],
    ['onedrive', 'de', ['Name', 'Geändert', 'Besitzer']],
    ['dropbox', 'en', ['Name', 'Modified', 'Owner']],
    ['dropbox', 'de', ['Name', 'Zuletzt geändert', 'Besitzer']],
  ] as const)('is named after the last change in the %s style (%s), not "Opened"', async (style, lng, wanted) => {
    localStorage.setItem('solid-drive.style', style);
    const { container } = await renderTable(lng);
    expect(headings(container)).toEqual(wanted);
    expect(screen.queryByText(/^(Opened|Geöffnet)$/)).not.toBeInTheDocument();
  });
});
