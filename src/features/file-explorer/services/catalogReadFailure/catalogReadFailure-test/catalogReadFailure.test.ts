import { describe, it, expect } from 'vitest';
import { CatalogReadError } from '@/infrastructure/solid/catalogSnapshot';
import {
  CATALOG_NOT_READ_REASONS,
  catalogNotReadReason,
  catalogReadFailureOfReason,
} from '../catalogReadFailure-file/catalogReadFailure';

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
