/**
 * Uploads refuse names with `: * ? " < > |`. A server that keeps files on
 * disk lists such a file under a different URL than the one it was saved
 * to, and the app would then lose track of it. Files that already have
 * such a name keep working, so they can still be restored.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { childResourceUri, whyNameCannotBeUploaded, whyNameCannotBeStored } from '../resourceName-file/resourceName';

const WINDOWS_RESERVED = [':', '*', '?', '"', '<', '>', '|'];

describe('whyNameCannotBeUploaded', () => {
  it.each([
    'Notes: draft.txt',
    'a*b.txt',
    'Why?.txt',
    'say "hi".txt',
    'angle <brackets>.txt',
    'a>b.txt',
    'pipe|name.txt',
  ])('refuses %j', (name) => {
    expect(whyNameCannotBeUploaded(name)).toBe('windows-reserved-character');
  });

  it.each([
    'Track #1.mp3',
    '100%.txt',
    'report%20final.txt',
    'a+b.txt',
    'amp&ersand.txt',
    'semi;colon.txt',
    'two  spaces.txt',
    'naïve résumé.pdf',
    '日本語.txt',
    'Отчёт.pdf',
  ])('accepts %j', (name) => {
    expect(whyNameCannotBeUploaded(name)).toBeNull();
  });

  it.each(['', '..', 'index.ttl', 'rule.acl', 'back\\slash.txt'])(
    'gives the same reason as for any stored name when refusing %j',
    (name) => {
      expect(whyNameCannotBeUploaded(name)).toBe(whyNameCannotBeStored(name));
    },
  );

  it('refuses a name with one of the seven characters wherever it appears', () => {
    const nameWithReservedCharacter = fc
      .tuple(fc.string(), fc.constantFrom(...WINDOWS_RESERVED), fc.string())
      .map(([before, character, after]) => `${before}${character}${after}`);

    fc.assert(fc.property(nameWithReservedCharacter, (name) => whyNameCannotBeUploaded(name) !== null));
  });
});

describe('a file that already has such a name', () => {
  it.each(['Notes: draft.txt', 'Why?.txt', 'say "hi".txt', 'a*b.txt'])('still gets a URL for %j', (name) => {
    expect(childResourceUri('https://pod.example/docs/', name)).toBe(`https://pod.example/docs/${encodeURIComponent(name)}`);
  });
});
