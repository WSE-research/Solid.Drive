import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { knownUploadErrorMessage } from '../uploadErrorMessage-file/uploadErrorMessage';
import { ResourceExistsError } from '@/infrastructure/solid/conditionalWrite';
import { InvalidResourceNameError } from '@/infrastructure/solid/resourceName';

const translate = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${JSON.stringify(options)}` : key) as unknown as TFunction;
const target = { fileName: 'notes.txt', folderLabel: 'My Drive' };

describe('knownUploadErrorMessage', () => {
  it('reports a duplicate, naming the file and its folder, when the file already exists', () => {
    const message = knownUploadErrorMessage(new ResourceExistsError('https://pod.example/docs/notes.txt/'), target, translate);

    expect(message).toBe('fileExplorer.uploadDuplicate:{"name":"notes.txt","folder":"My Drive"}');
  });

  it.each([
    ['index.ttl', 'reserved'],
    ['..', 'dot-segment'],
    ['inbox', 'pod-system-name'],
  ] as const)('picks the message that matches why %s cannot be stored', (name, problem) => {
    const message = knownUploadErrorMessage(new InvalidResourceNameError(name, problem), target, translate);

    expect(message).toBe(`fileExplorer.nameProblem.${problem}`);
  });

  it('returns no message for any other error, so the caller can show its own', () => {
    expect(knownUploadErrorMessage(new Error('403 Forbidden'), target, translate)).toBeUndefined();
    expect(knownUploadErrorMessage('offline', target, translate)).toBeUndefined();
  });
});
