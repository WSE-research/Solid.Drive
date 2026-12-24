import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import enLocale from '@/app/locales/en.json';
import deLocale from '@/app/locales/de.json';
import { NavRail } from '../NavRail-file/NavRail';

const renderRail = async (lng: 'en' | 'de') => {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: { en: { translation: enLocale }, de: { translation: deLocale } },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <NavRail accountName="A" onNewFolder={() => undefined} onFilesPicked={() => undefined} />
    </I18nextProvider>,
  );
};

const railLabels = () =>
  screen
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'))
    .filter((label): label is string => label !== null);

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('sidebar words and order in the Google Drive style', () => {
  it('reads New, Home, My Drive, Shared with me, Trash, Requests, People in English', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderRail('en');
    const labels = railLabels();
    const wanted = ['New', 'Home', 'My Drive', 'Shared with me', 'Trash', 'Requests', 'People'];
    expect(labels.filter((label) => wanted.includes(label))).toEqual(wanted);
  });

  it('reads Neu, Startseite, Meine Ablage, Für mich freigegeben, Papierkorb in German', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderRail('de');
    const labels = railLabels();
    for (const word of ['Neu', 'Startseite', 'Meine Ablage', 'Für mich freigegeben', 'Papierkorb']) {
      expect(labels).toContain(word);
    }
  });

  it('adds no Recent or Starred destination', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderRail('en');
    const labels = railLabels();
    expect(labels).not.toContain('Recent');
    expect(labels).not.toContain('Starred');
  });

  it('keeps Solid.Drive words for the other styles', async () => {
    // Dropbox: the OneDrive style words My files differently and draws the create control on the title row.
    localStorage.setItem('solid-drive.style', 'dropbox');
    await renderRail('en');
    const labels = railLabels();
    expect(labels).toEqual(expect.arrayContaining(['Create or upload', 'My Files', 'Shared', 'Recycle bin']));
    expect(labels).not.toContain('My Drive');
  });
});
