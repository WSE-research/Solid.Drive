import { describe, it, expect } from 'vitest';
import en from '@/app/locales/en.json';
import de from '@/app/locales/de.json';

const labels = (locale: typeof en) =>
  (locale.oneDriveLayout.styleLabels as Record<string, Record<string, unknown>>).dropbox;

describe('Dropbox style words', () => {
  it('uses the English words of the Dropbox web app', () => {
    expect(labels(en)).toMatchObject({
      myFiles: 'All files',
      trash: 'Deleted files',
      create: 'New',
      createOrUpload: 'New',
      createMenu: { uploadFiles: 'Upload' },
      shared: 'Shared',
      column: { modified: 'Modified', size: 'Size', sharing: 'Access' },
    });
  });

  it('uses the German words of the Dropbox web app', () => {
    expect(labels(de as unknown as typeof en)).toMatchObject({
      myFiles: 'Alle Dateien',
      shared: 'Freigegeben',
      trash: 'Gelöschte Dateien',
      create: 'Neu',
      createOrUpload: 'Neu',
      createMenu: { uploadFiles: 'Hochladen' },
      column: { sharing: 'Zugriff' },
    });
  });

  it('does not rename Requests, People or Home', () => {
    for (const locale of [en, de] as unknown as (typeof en)[]) {
      const own = labels(locale);
      expect(own).not.toHaveProperty('requests');
      expect(own).not.toHaveProperty('people');
      expect(own).not.toHaveProperty('recent');
    }
  });
});
