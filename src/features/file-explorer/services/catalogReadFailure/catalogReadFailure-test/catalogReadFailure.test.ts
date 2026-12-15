import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { CatalogReadError } from '@/infrastructure/solid/catalogSnapshot';
import { NoWritePreconditionError, RdfDocumentKeptChangingError } from '@/infrastructure/solid/rdfDocumentUpdate';
import {
  CATALOG_NOT_READ_REASONS,
  catalogNotReadReason,
  catalogReadFailureOfReason,
  catalogWriteRefusal,
  catalogWriteRefusalMessage,
} from '../catalogReadFailure-file/catalogReadFailure';
import { englishTranslate } from './englishTranslate';

const catalogUri = 'https://pod.example/catalog.ttl';

describe('catalogReadFailure', () => {
  it.each(['unreadable', 'damaged', 'not-a-catalog'] as const)('gives the reason for a catalog that is %s, and maps it back', (failure) => {
    const reason = catalogNotReadReason(new CatalogReadError(failure, catalogUri, 'detail'));

    expect(reason).toBe(CATALOG_NOT_READ_REASONS[failure]);
    expect(catalogReadFailureOfReason(reason)).toBe(failure);
  });

  it('counts any other error while reading as unreadable', () => {
    expect(catalogNotReadReason(new Error('boom'))).toBe(CATALOG_NOT_READ_REASONS.unreadable);
    expect(catalogNotReadReason('boom')).toBe(CATALOG_NOT_READ_REASONS.unreadable);
  });

  it('says that nothing was moved, in every reason', () => {
    for (const reason of Object.values(CATALOG_NOT_READ_REASONS)) {
      expect(reason).toContain('nothing was moved to the Recycle bin');
    }
  });

  it('does not take another failure reason for a catalog failure', () => {
    expect(catalogReadFailureOfReason('This folder cannot be deleted.')).toBeNull();
    expect(catalogReadFailureOfReason('')).toBeNull();
  });
});

describe('catalogWriteRefusal', () => {
  const translate = englishTranslate as unknown as TFunction;
  /** How the upload and new-folder hooks pass a catalog error on. */
  const wrapped = (cause: unknown) => new Error(`Catalog could not be updated. ${String(cause)}`, { cause });

  it.each(['unreadable', 'damaged', 'not-a-catalog'] as const)('finds a catalog that is %s, also behind the error of an upload', (failure) => {
    const error = new CatalogReadError(failure, catalogUri, 'detail');

    expect(catalogWriteRefusal(error)).toBe(failure);
    expect(catalogWriteRefusal(wrapped(error))).toBe(failure);
  });

  it('finds a write refused because the server offers no safe way to make it', () => {
    expect(catalogWriteRefusal(wrapped(new NoWritePreconditionError(catalogUri)))).toBe('unsafe-write');
  });

  it('finds a write given up because the catalog kept changing, and says so in words', () => {
    const error = wrapped(new RdfDocumentKeptChangingError(catalogUri, 8));

    expect(catalogWriteRefusal(error)).toBe('kept-changing');
    expect(catalogWriteRefusalMessage(error, translate)).toBe(
      'The catalog of your files changed again and again while Solid.Drive tried to save, perhaps because another app is writing to it, so nothing was saved. Try again in a moment.',
    );
  });

  it('finds nothing in any other error, and stops at an error that is its own cause', () => {
    const loop = new Error('loop');
    (loop as { cause?: unknown }).cause = loop;

    expect(catalogWriteRefusal(new Error('403 Forbidden'))).toBeNull();
    expect(catalogWriteRefusal('boom')).toBeNull();
    expect(catalogWriteRefusal(loop)).toBeNull();
  });

  it('says that the document at the catalog address is not a Solid.Drive catalog', () => {
    expect(catalogWriteRefusalMessage(wrapped(new CatalogReadError('not-a-catalog', catalogUri, 'detail')), translate)).toBe(
      'The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved.',
    );
  });

  it('has a message for every refusal, in English and German', async () => {
    const de = (await import('@/app/locales/de.json')).default as { fileExplorer: { catalogWriteRefused: Record<string, string> } };
    for (const refusal of ['unreadable', 'damaged', 'not-a-catalog', 'unsafe-write', 'kept-changing']) {
      expect(englishTranslate(`fileExplorer.catalogWriteRefused.${refusal}`)).not.toBe(`fileExplorer.catalogWriteRefused.${refusal}`);
      expect(de.fileExplorer.catalogWriteRefused[refusal]).toBeTruthy();
    }
  });

  it('gives no message for an error that is not a refusal, so the caller keeps its own', () => {
    expect(catalogWriteRefusalMessage(new Error('403 Forbidden'), translate)).toBeUndefined();
  });
});
