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
  it('reads New, Home, My Drive, Shared with me, Recent, Starred, Trash, Requests, People in English', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderRail('en');
    const labels = railLabels();
    const wanted = ['New', 'Home', 'My Drive', 'Shared with me', 'Recent', 'Starred', 'Trash', 'Requests', 'People'];
    expect(labels.filter((label) => wanted.includes(label))).toEqual(wanted);
  });

  it('reads Neu, Startseite, Meine Ablage, Für mich freigegeben, Zuletzt, Markiert, Papierkorb in German, in that order', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderRail('de');
    const labels = railLabels();
    const wanted = ['Neu', 'Startseite', 'Meine Ablage', 'Für mich freigegeben', 'Zuletzt', 'Markiert', 'Papierkorb'];
    expect(labels.filter((label) => wanted.includes(label))).toEqual(wanted);
  });

  it('marks Recent as the current page on ?view=recently-changed', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    window.history.replaceState({}, '', '/?view=recently-changed');
    await renderRail('en');
    expect(screen.getByRole('button', { name: 'Recent' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it.each(['dropbox', 'onedrive'])('offers no Recent destination in the %s style, and marks Home on ?view=recently-changed', async (style) => {
    localStorage.setItem('solid-drive.style', style);
    window.history.replaceState({}, '', '/?view=recently-changed');
    await renderRail('en');
    expect(railLabels()).not.toContain('Recent');
    expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps Solid.Drive words for the other styles', async () => {
    // The OneDrive style words My files differently and draws the create control on the title row.
    localStorage.setItem('solid-drive.style', 'onedrive');
    await renderRail('en');
    const labels = railLabels();
    expect(labels).toEqual(expect.arrayContaining(['My files', 'Shared', 'Recycle bin']));
    expect(labels).not.toContain('My Drive');
  });
});
