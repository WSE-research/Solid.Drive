import type { ReactNode } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createInstance, type i18n as I18n } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import {
  type TranslateFunction,
  styleLabelKey,
  translateForStyle,
  useStyleLabel,
} from '../useStyleLabel-file/useStyleLabel';
import { STYLES, useStylePreference, type Style } from '@/features/onedrive-layout/hooks/useThemePreference';
import enLocale from '@/app/locales/en.json';
import deLocale from '@/app/locales/de.json';

const RESOURCES = {
  en: {
    translation: {
      oneDriveLayout: {
        myFiles: 'My Files',
        trash: 'Recycle bin',
        shared: 'Shared',
        trashView: { confirm: { emptyTrash: 'Delete {{count}} items from the Recycle bin?' } },
        styleLabels: {
          gdrive: {
            myFiles: 'My Drive',
            trashView: { confirm: { emptyTrash: 'Delete {{count}} items from the Trash?' } },
          },
          dropbox: { trash: 'Deleted files' },
        },
      },
    },
  },
  de: {
    translation: {
      oneDriveLayout: {
        myFiles: 'Meine Dateien',
        trash: 'Papierkorb',
        styleLabels: { gdrive: { myFiles: 'Mein Laufwerk' } },
      },
    },
  },
};

const makeI18n = async (lng = 'en', debug = false): Promise<I18n> => {
  const instance = createInstance();
  await instance.use(initReactI18next).init({
    lng,
    fallbackLng: 'en',
    resources: RESOURCES,
    interpolation: { escapeValue: false },
    debug,
  });
  return instance;
};

const asTranslate = (i18n: I18n): TranslateFunction => i18n.t as unknown as TranslateFunction;

describe('styleLabelKey', () => {
  it('puts the style in front of the path below oneDriveLayout', () => {
    expect(styleLabelKey('gdrive', 'oneDriveLayout.myFiles')).toBe(
      'oneDriveLayout.styleLabels.gdrive.myFiles',
    );
    expect(styleLabelKey('dropbox', 'oneDriveLayout.trashView.empty')).toBe(
      'oneDriveLayout.styleLabels.dropbox.trashView.empty',
    );
  });

  it('has no override for keys outside the layout or inside the override tree', () => {
    expect(styleLabelKey('gdrive', 'fileExplorer.myDrive')).toBeNull();
    expect(styleLabelKey('gdrive', 'oneDriveLayout.styleLabels.gdrive.myFiles')).toBeNull();
  });
});

describe('translateForStyle', () => {
  it('returns the style override when there is one', async () => {
    const t = asTranslate(await makeI18n());
    expect(translateForStyle(t, 'gdrive', 'oneDriveLayout.myFiles', 'fallback')).toBe('My Drive');
    expect(translateForStyle(t, 'dropbox', 'oneDriveLayout.trash')).toBe('Deleted files');
  });

  it('falls back to the default key when the style has no override', async () => {
    const t = asTranslate(await makeI18n());
    expect(translateForStyle(t, 'onedrive', 'oneDriveLayout.myFiles', 'fallback')).toBe('My Files');
    expect(translateForStyle(t, 'dropbox', 'oneDriveLayout.myFiles', 'fallback')).toBe('My Files');
  });

  it('falls back to the fallback text when neither key exists, never to a raw key', async () => {
    const t = asTranslate(await makeI18n());
    expect(translateForStyle(t, 'gdrive', 'oneDriveLayout.unknown', 'Plain text')).toBe('Plain text');
    expect(translateForStyle(t, 'gdrive', 'oneDriveLayout.unknown', { defaultValue: 'Option text' })).toBe(
      'Option text',
    );
  });

  it('interpolates values into an override and into the default', async () => {
    const t = asTranslate(await makeI18n());
    const key = 'oneDriveLayout.trashView.confirm.emptyTrash';
    expect(translateForStyle(t, 'gdrive', key, { count: 3 })).toBe('Delete 3 items from the Trash?');
    expect(translateForStyle(t, 'onedrive', key, { count: 3 })).toBe(
      'Delete 3 items from the Recycle bin?',
    );
  });

  it('passes a third options argument on next to a fallback text', async () => {
    const t = asTranslate(await makeI18n());
    expect(translateForStyle(t, 'gdrive', 'oneDriveLayout.unknown', '{{count}} selected', { count: 1 })).toBe(
      '1 selected',
    );
  });

  it('follows a language switch for override and default', async () => {
    const i18n = await makeI18n('en');
    const forStyle = (style: Style, key: string) =>
      translateForStyle(asTranslate(i18n), style, key, undefined, undefined, i18n);
    expect(forStyle('gdrive', 'oneDriveLayout.myFiles')).toBe('My Drive');
    await i18n.changeLanguage('de');
    expect(forStyle('gdrive', 'oneDriveLayout.myFiles')).toBe('Mein Laufwerk');
    expect(forStyle('dropbox', 'oneDriveLayout.myFiles')).toBe('Meine Dateien');
  });

  it('does not show an English override to a German user whose language has none', async () => {
    const i18n = await makeI18n('de');
    expect(translateForStyle(asTranslate(i18n), 'dropbox', 'oneDriveLayout.trash', undefined, undefined, i18n)).toBe(
      'Papierkorb',
    );
  });

  it('treats a style identifier that no resource names like a style without overrides', async () => {
    const t = asTranslate(await makeI18n());
    expect(translateForStyle(t, 'nonsense' as never, 'oneDriveLayout.myFiles')).toBe('My Files');
  });

  it('logs no missing-key message for a missing override', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const i18n = await makeI18n('en', true);
    const t = asTranslate(i18n);
    log.mockClear();
    translateForStyle(t, 'onedrive', 'oneDriveLayout.myFiles', 'My Files', undefined, i18n);
    const lines = [...log.mock.calls, ...warn.mock.calls].map((call) => call.join(' '));
    expect(lines.filter((line) => line.includes('missingKey'))).toEqual([]);
    log.mockRestore();
    warn.mockRestore();
  });
});

describe('useStyleLabel', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const wrap = (i18n: I18n) => ({ children }: { children: ReactNode }) => (
    <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  );

  it('uses the stored style', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const i18n = await makeI18n();
    const { result } = renderHook(() => useStyleLabel(), { wrapper: wrap(i18n) });
    expect(result.current('oneDriveLayout.myFiles', 'x')).toBe('My Drive');
  });

  it('keeps the default words for the default style', async () => {
    const i18n = await makeI18n();
    const { result } = renderHook(() => useStyleLabel(), { wrapper: wrap(i18n) });
    expect(result.current('oneDriveLayout.myFiles', 'x')).toBe('My Files');
  });

  it('shows the German override or the German default, never the English override', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    const i18n = await makeI18n('de');
    const { result } = renderHook(() => useStyleLabel(), { wrapper: wrap(i18n) });
    expect(result.current('oneDriveLayout.trash')).toBe('Papierkorb');
  });

  it('changes its answer when the style changes', async () => {
    const i18n = await makeI18n();
    const { result } = renderHook(
      () => ({ label: useStyleLabel(), style: useStylePreference() }),
      { wrapper: wrap(i18n) },
    );
    expect(result.current.label('oneDriveLayout.trash')).toBe('Recycle bin');
    act(() => result.current.style[1]('dropbox'));
    expect(result.current.label('oneDriveLayout.trash')).toBe('Deleted files');
  });
});

describe('style label resources in the shipped locales', () => {
  type Tree = { [key: string]: string | Tree };

  const leaves = (tree: Tree | undefined, prefix = ''): string[] =>
    Object.entries(tree ?? {}).flatMap(([key, value]) =>
      typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`),
    );

  const resolve = (tree: Tree, path: string): unknown =>
    path.split('.').reduce<unknown>((node, part) => (node as Tree | undefined)?.[part], tree);

  const en = (enLocale as { oneDriveLayout: Tree & { styleLabels?: Tree } }).oneDriveLayout;
  const de = (deLocale as { oneDriveLayout: Tree & { styleLabels?: Tree } }).oneDriveLayout;

  it('names only known styles', () => {
    for (const locale of [en, de]) {
      for (const style of Object.keys(locale.styleLabels ?? {})) {
        expect(STYLES as readonly string[]).toContain(style);
      }
    }
  });

  it('has the same overrides in English and German', () => {
    expect(leaves(de.styleLabels).sort()).toEqual(leaves(en.styleLabels).sort());
  });

  it('overrides only keys that exist as defaults', () => {
    for (const locale of [en, de]) {
      for (const style of Object.keys(locale.styleLabels ?? {})) {
        for (const path of leaves(locale.styleLabels?.[style] as Tree)) {
          expect(typeof resolve(locale, path)).toBe('string');
        }
      }
    }
  });
});
