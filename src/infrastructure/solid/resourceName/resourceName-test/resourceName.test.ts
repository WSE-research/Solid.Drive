import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  childContainerUri,
  childResourceUri,
  InvalidResourceNameError,
  whyNameCannotBeStored,
} from '../resourceName-file/resourceName';

const folder = 'https://pod.example/docs/';

describe('whyNameCannotBeStored', () => {
  it.each([
    'My Report.txt',
    'two  spaces.txt',
    'naïve résumé.pdf',
    'quote".txt',
    'hash#tag.txt',
    'what?.txt',
    'a+b.txt',
    'semi;colon.txt',
    'amp&ersand.txt',
    'colon:name.txt',
    '100%.txt',
    'report%20final.txt',
    'Report (1).pdf',
    '日本語.txt',
    'Отчёт.pdf',
    '.hidden',
    'index.ttl.bak',
    'notes.acl.txt',
  ])('accepts the name %s', (name) => {
    expect(whyNameCannotBeStored(name)).toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['.', 'dot-segment'],
    ['..', 'dot-segment'],
    ['...', 'dot-segment'],
    [' ', 'dot-segment'],
    ['. .', 'dot-segment'],
    ['a/b.txt', 'path-separator'],
    ['a\\b.txt', 'path-separator'],
    ['tab\there.txt', 'control-character'],
    ['line\nbreak.txt', 'control-character'],
    ['del\u007f.txt', 'control-character'],
    ['index.ttl', 'reserved'],
    ['notes.acl', 'reserved'],
    ['.acl', 'reserved'],
    ['photo.meta', 'reserved'],
    ['half\uD800.txt', 'malformed'],
  ])('refuses the name %j and gives the reason %s', (name, problem) => {
    expect(whyNameCannotBeStored(name)).toBe(problem);
  });
});

describe('childResourceUri', () => {
  it.each([
    ['My Report.txt', 'My%20Report.txt'],
    ['quote".txt', 'quote%22.txt'],
    ['hash#tag.txt', 'hash%23tag.txt'],
    ['what?.txt', 'what%3F.txt'],
    ['a+b.txt', 'a%2Bb.txt'],
    ['semi;colon.txt', 'semi%3Bcolon.txt'],
    ['amp&ersand.txt', 'amp%26ersand.txt'],
    ['colon:name.txt', 'colon%3Aname.txt'],
    ['100%.txt', '100%25.txt'],
    ['report%20final.txt', 'report%2520final.txt'],
    ['Report (1).pdf', 'Report%20(1).pdf'],
    ['angle <brackets>.txt', 'angle%20%3Cbrackets%3E.txt'],
    ['日本語.txt', '%E6%97%A5%E6%9C%AC%E8%AA%9E.txt'],
  ])('encodes %s exactly once, with upper-case hex digits as the server stores them', (name, segment) => {
    expect(childResourceUri(folder, name)).toBe(`${folder}${segment}`);
  });

  it('gives names that differ only in case different URLs', () => {
    expect(childResourceUri(folder, 'Notes.txt')).not.toBe(childResourceUri(folder, 'notes.txt'));
  });

  it('adds the slash when the container address has none', () => {
    expect(childResourceUri('https://pod.example/docs', 'a.txt')).toBe(`${folder}a.txt`);
  });

  it('throws an error holding the name and the reason when the name is refused', () => {
    const attempt = () => childResourceUri(folder, '..');
    expect(attempt).toThrow(InvalidResourceNameError);
    expect(attempt).toThrow(expect.objectContaining({ problem: 'dot-segment', resourceName: '..' }));
  });

  it('for any accepted name, builds a last segment with no slash, hash, or question mark that decodes back to the name', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', minLength: 1 }), (name) => {
        fc.pre(whyNameCannotBeStored(name) === null);
        const uri = childResourceUri(folder, name);
        const segment = uri.slice(folder.length);
        expect(segment).not.toMatch(/[/#?]/);
        expect(decodeURIComponent(segment)).toBe(name);
      }),
    );
  });
});

describe('childContainerUri', () => {
  it('builds the container URL from the encoded name and ends it with a slash', () => {
    expect(childContainerUri(folder, 'Track #1.mp3')).toBe(`${folder}Track%20%231.mp3/`);
  });

  it('refuses ".." because it would point outside the parent', () => {
    expect(() => childContainerUri(folder, '..')).toThrow(InvalidResourceNameError);
  });
});
