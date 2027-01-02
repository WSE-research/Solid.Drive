/**
 * Integration test: NewFolderInput + useCreateFolder + validateFolderName together.
 *
 * Requests use an in-memory Pod while the actual catalog logic runs unchanged.
 * Mocks cover authentication (providing the Pod's fetch), the profile link
 * (since the Pod has no WebID document), translations (returning their keys),
 * toast notifications, and catalog change notifications.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { parseCatalog } from '@/infrastructure/solid/catalog';

const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => key],
}));

let pod: FakePod;
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({
    session: { webId: 'https://pod.example/profile/card#me' },
    fetch: pod.fetch,
  }),
}));

vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalog')>()),
  linkCatalogToProfile: vi.fn(async () => undefined),
}));

vi.mock('@/shared/hooks/useCatalogVersion', () => ({
  notifyCatalogChanged: vi.fn(),
}));

import { NewFolderInput } from '../NewFolderInput-file/NewFolderInput';

const root = 'https://pod.example/';
const files = `${root}files/`;
const catalogUri = `${root}catalog.ttl`;
const containerAt = (uri: string) => ({ uri, read: vi.fn(async () => undefined) }) as unknown as SolidContainer;

function submit(name: string, folderTitles: ReadonlyMap<string, string> = new Map(), parentUri = files) {
  const onDone = vi.fn();
  render(
    <NewFolderInput
      parentContainer={containerAt(parentUri)}
      catalogUri={catalogUri}
      profileHasCatalog
      folderTitles={folderTitles}
      storageRootUri={root}
      onDone={onDone}
    />,
  );
  fireEvent.change(screen.getByRole('textbox'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'fileExplorer.createFolder' }));
  return onDone;
}

function catalogRows() {
  const body = pod.body(catalogUri);
  return body ? parseCatalog(body, catalogUri) : [];
}

describe('NewFolderInput (integration)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pod = new FakePod(root);
    pod.mkdir(files);
  });

  it('creates a folder named after the trimmed name and lists it in the catalog under that title', async () => {
    const onDone = submit('  My Project Docs  ');

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(pod.has(`${files}My%20Project%20Docs/`)).toBe(true);
    expect(catalogRows()).toEqual([expect.objectContaining({ uri: `${files}My%20Project%20Docs/`, title: 'My Project Docs' })]);
  });

  it('creates nothing while the user types, and only Enter submits the name', async () => {
    const onDone = vi.fn();
    render(
      <NewFolderInput
        parentContainer={containerAt(files)}
        catalogUri={catalogUri}
        profileHasCatalog
        folderTitles={new Map()}
        storageRootUri={root}
        onDone={onDone}
      />,
    );
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Reports' } });
    fireEvent.keyDown(input, { key: 'a' });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(pod.writes()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(pod.has(`${files}Reports/`)).toBe(true);
  });

  it('blocks submission and shows validation error for names with illegal characters', () => {
    const onDone = submit('bad/name');

    expect(screen.getByText('fileExplorer.newFolderInvalidChars')).toBeInTheDocument();
    expect(pod.writes()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('blocks submission for a name that would point at the parent folder', () => {
    const onDone = submit('..');

    expect(screen.getByText('fileExplorer.nameProblem.dot-segment')).toBeInTheDocument();
    expect(pod.writes()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows an error and stays open when the name is reserved by the Pod at the top of My Files', async () => {
    const onDone = submit('Inbox', new Map(), root);

    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('fileExplorer.nameProblem.pod-system-name'));
    expect(pod.writes()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('says the name is taken and stays open when a folder of that name exists', async () => {
    pod.mkdir(`${files}docs/`);
    const onDone = submit('docs');

    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('fileExplorer.newFolderExists'));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('says the name is taken when the catalog lists it in this folder under the old lower-case container', async () => {
    pod.mkdir(`${files}my-photos/`);
    const onDone = submit('My Photos', new Map([[`${files}my-photos/`, 'My Photos']]));

    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('fileExplorer.newFolderExists'));
    expect(pod.writes()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the general error and stays open when the pod refuses the folder', async () => {
    pod.intercept = (request) => (request.method === 'PUT' && request.url === `${files}valid-name/` ? new Response(null, { status: 403 }) : undefined);
    const onDone = submit('valid-name');

    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('fileExplorer.newFolderError'));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the general error and removes the folder when the catalog write fails', async () => {
    pod.intercept = (request) => (request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD' ? new Response(null, { status: 503 }) : undefined);
    const onDone = submit('valid-name');

    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('fileExplorer.newFolderError'));
    expect(pod.has(`${files}valid-name/`)).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
  });
});
