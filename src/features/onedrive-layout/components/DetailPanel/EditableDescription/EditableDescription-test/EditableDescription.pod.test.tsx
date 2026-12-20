/**
 * The description editor against an in-memory Pod, with the real catalog
 * and index.ttl writers. `initial` is always what the catalog row on the
 * Pod says, as useResourceDetails passes it, so a test sees what the
 * detail panel shows after a reload or a new selection.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Parser, Store } from 'n3';
import { parseCatalog } from '@/infrastructure/solid/catalog';
import { useCatalogVersion } from '@/shared/hooks/useCatalogVersion';
import { EditableDescription } from '../EditableDescription-file/EditableDescription';

const CATALOG = 'https://pod.example/catalog.ttl';
const CONTAINER_A = 'https://pod.example/docs/a.txt/';
const CONTAINER_B = 'https://pod.example/docs/b.txt/';
const FILE_A = `${CONTAINER_A}index.ttl`;
const FILE_B = `${CONTAINER_B}index.ttl`;
const SCHEMA_DESCRIPTION = 'http://schema.org/description';

/**
 * Documents with strong ETags; PUT honours If-Match, PATCH is refused, so
 * writes take the conditional-PUT path. `intercept` can hold or answer a
 * request before the Pod does.
 */
class Pod {
  private readonly docs = new Map<string, { text: string; version: number }>();
  private nextVersion = 1;
  readonly requests: { method: string; url: string }[] = [];
  intercept: (method: string, url: string) => Promise<Response | undefined> | undefined = () => undefined;

  seed(url: string, text: string): void {
    this.docs.set(url, { text, version: this.nextVersion++ });
  }

  text(url: string): string {
    return this.docs.get(url)?.text ?? '';
  }

  readonly fetch = async (input: RequestInfo, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    this.requests.push({ method, url });
    const intercepted = await this.intercept(method, url);
    if (intercepted) return intercepted;

    if (method === 'GET' && url.endsWith('/')) return this.listing(url);
    const doc = this.docs.get(url);
    if (method === 'GET' || method === 'HEAD') {
      if (!doc) return new Response(null, { status: 404 });
      return new Response(method === 'HEAD' ? null : doc.text, {
        status: 200,
        headers: { 'Content-Type': 'text/turtle', ETag: `"v${doc.version}"` },
      });
    }
    if (method === 'PUT') {
      const ifMatch = (init?.headers as Record<string, string> | undefined)?.['If-Match'];
      if (ifMatch && ifMatch !== (doc && `"v${doc.version}"`)) return new Response(null, { status: 412 });
      this.seed(url, String(init?.body));
      return new Response(null, { status: 205 });
    }
    return new Response(null, { status: 405 });
  };

  /** The documents directly below a container, as a Solid server lists them. */
  private listing(container: string): Response {
    const children = [...this.docs.keys()].filter((url) => url.startsWith(container) && !url.slice(container.length).includes('/'));
    const body = `@prefix ldp: <http://www.w3.org/ns/ldp#> .\n<${container}> a ldp:Container ${children.map((child) => `; ldp:contains <${child}>`).join(' ')} .`;
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/turtle' } });
  }

  writes(): string[] {
    return this.requests.filter((request) => request.method !== 'GET' && request.method !== 'HEAD').map((request) => request.url);
  }
}

let pod: Pod;

vi.mock('@ldo/solid-react', () => ({
  useLdo: () => ({ getResource: () => ({ type: 'SolidLeaf', isFetched: () => false, read: vi.fn() }) }),
  useSolidAuth: () => ({ fetch: pod.fetch }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => [(key: string, fallback?: string) => fallback ?? key] }));
const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError, showSuccess: vi.fn(), confirm: vi.fn() }),
}));

const catalogTurtle = (descriptionA: string, descriptionB: string) => `
  @prefix dcat: <http://www.w3.org/ns/dcat#> .
  @prefix dcterms: <http://purl.org/dc/terms/> .
  <${CATALOG}> a dcat:Catalog ; dcat:dataset <${FILE_A}>, <${FILE_B}> .
  <${FILE_A}> a dcat:Dataset ; dcterms:title "a.txt" ; dcterms:description "${descriptionA}" .
  <${FILE_B}> a dcat:Dataset ; dcterms:title "b.txt" ; dcterms:description "${descriptionB}" .
`;

const indexTurtle = (file: string, name: string, description: string) => `
  @prefix schema: <http://schema.org/> .
  <${file}> schema:name "${name}" ; schema:description "${description}" .
`;

/** What the detail panel shows for a file: its catalog row's description. */
const shownDescription = (file: string) =>
  parseCatalog(pod.text(CATALOG), CATALOG).find((row) => row.uri === file)?.description;

/** Every `schema:description` the file's own index.ttl states. */
const indexDescriptions = (file: string) =>
  new Store(new Parser({ baseIRI: file }).parse(pod.text(file))).getObjects(file, SCHEMA_DESCRIPTION, null).map((term) => term.value);

const editorFor = (file: string) => (
  <EditableDescription metadataUri={file} containerUri={file.slice(0, -'index.ttl'.length)} catalogUri={CATALOG} catalogEntryUri={file} initial={shownDescription(file)} />
);

/** Holds the first read of the catalog until the test lets it fail or pass. */
function holdFirstCatalogRead() {
  let release!: (response: Response | undefined) => void;
  const held = new Promise<Response | undefined>((resolve) => {
    release = resolve;
  });
  let used = false;
  pod.intercept = (method, url) => {
    if (used || method !== 'GET' || url !== CATALOG) return undefined;
    used = true;
    return held;
  };
  return {
    fail: () => release(new Response(null, { status: 503, statusText: 'Service Unavailable' })),
    pass: () => release(undefined),
  };
}

describe('EditableDescription on a Pod: a saved description is the one shown afterwards', () => {
  beforeEach(() => {
    mockShowError.mockClear();
    pod = new Pod();
    pod.seed(CATALOG, catalogTurtle('old text', 'B: its own text'));
    pod.seed(FILE_A, indexTurtle(FILE_A, 'a.txt', 'old text'));
    pod.seed(FILE_B, indexTurtle(FILE_B, 'b.txt', 'B: its own text'));
  });

  it('shows the saved description after selecting another file and coming back', async () => {
    const user = userEvent.setup();
    const { rerender } = render(editorFor(FILE_A));
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'new text');
    await user.tab();
    await waitFor(() => expect(indexDescriptions(FILE_A)).toEqual(['new text']));

    rerender(editorFor(FILE_B));
    rerender(editorFor(FILE_A));

    expect(screen.getByRole('textbox')).toHaveValue('new text');
  });

  it('writes the same text into the catalog row and the file\'s own index.ttl', async () => {
    const user = userEvent.setup();
    render(editorFor(FILE_A));
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'new text{Enter}');
    await waitFor(() => expect(indexDescriptions(FILE_A)).toEqual(['new text']));

    expect(shownDescription(FILE_A)).toBe('new text');
    expect(shownDescription(FILE_B)).toBe('B: its own text');
    expect(indexDescriptions(FILE_B)).toEqual(['B: its own text']);
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('tells catalog readers to read the catalog again once the row is saved', async () => {
    const user = userEvent.setup();
    const version = renderHook(() => useCatalogVersion(CATALOG));
    const before = version.result.current;
    render(editorFor(FILE_A));
    await user.type(screen.getByRole('textbox'), ' and more{Enter}');
    await waitFor(() => expect(version.result.current).toBeGreaterThan(before));
  });

  it('saves an edit back to the earlier text, too', async () => {
    const user = userEvent.setup();
    const { rerender } = render(editorFor(FILE_A));
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'new text{Enter}');
    await waitFor(() => expect(indexDescriptions(FILE_A)).toEqual(['new text']));
    rerender(editorFor(FILE_A));

    await user.clear(input);
    await user.type(input, 'old text{Enter}');
    await waitFor(() => expect(indexDescriptions(FILE_A)).toEqual(['old text']));
    expect(shownDescription(FILE_A)).toBe('old text');
  });
});

describe('EditableDescription on a Pod: a save never reaches another file', () => {
  beforeEach(() => {
    mockShowError.mockClear();
    pod = new Pod();
    pod.seed(CATALOG, catalogTurtle('A: old text', 'B: its own text'));
    pod.seed(FILE_A, indexTurtle(FILE_A, 'a.txt', 'A: old text'));
    pod.seed(FILE_B, indexTurtle(FILE_B, 'b.txt', 'B: its own text'));
  });

  it('keeps file B showing, and saving, its own description when the save of file A fails after B was selected', async () => {
    const user = userEvent.setup();
    const gate = holdFirstCatalogRead();
    const { rerender } = render(editorFor(FILE_A));
    await user.type(screen.getByRole('textbox'), ' edited');
    fireEvent.blur(screen.getByRole('textbox')); // the user clicks file B's row; the save of A starts
    rerender(editorFor(FILE_B));
    await act(async () => {
      gate.fail(); // A's save fails (offline, 403, …) after the selection moved
    });
    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('Could not save description'));
    await waitFor(() => expect(screen.getByRole('textbox')).not.toBeDisabled());

    expect(screen.getByRole('textbox')).toHaveValue('B: its own text');

    // What the next focus and blur of the field writes to file B:
    fireEvent.blur(screen.getByRole('textbox'));
    await waitFor(() => expect(screen.getByRole('textbox')).not.toBeDisabled());
    expect(pod.writes()).toEqual([]);
    expect(shownDescription(FILE_A)).toBe('A: old text');
    expect(shownDescription(FILE_B)).toBe('B: its own text');
    expect(indexDescriptions(FILE_B)).toEqual(['B: its own text']);
  });

  it('writes a save of file A that completes after B was selected to A only', async () => {
    const user = userEvent.setup();
    const gate = holdFirstCatalogRead();
    const { rerender } = render(editorFor(FILE_A));
    await user.type(screen.getByRole('textbox'), ' edited');
    fireEvent.blur(screen.getByRole('textbox'));
    rerender(editorFor(FILE_B));
    await act(async () => {
      gate.pass();
    });
    await waitFor(() => expect(indexDescriptions(FILE_A)).toEqual(['A: old text edited']));

    expect(shownDescription(FILE_A)).toBe('A: old text edited');
    expect(shownDescription(FILE_B)).toBe('B: its own text');
    expect(indexDescriptions(FILE_B)).toEqual(['B: its own text']);
    expect(screen.getByRole('textbox')).toHaveValue('B: its own text');
    expect(pod.writes()).toEqual([CATALOG, FILE_A]);
  });

  it('shows the saved text, and does not write the old one back, when the user returns to A while its save was running', async () => {
    const user = userEvent.setup();
    const gate = holdFirstCatalogRead();
    const { rerender } = render(editorFor(FILE_A));
    await user.type(screen.getByRole('textbox'), ' edited');
    fireEvent.blur(screen.getByRole('textbox'));
    rerender(editorFor(FILE_B));
    rerender(editorFor(FILE_A)); // the row still says "A: old text"
    expect(screen.getByRole('textbox')).toHaveValue('A: old text');

    await act(async () => {
      gate.pass();
    });
    await waitFor(() => expect(indexDescriptions(FILE_A)).toEqual(['A: old text edited']));
    rerender(editorFor(FILE_A)); // the catalog is read again
    expect(screen.getByRole('textbox')).toHaveValue('A: old text edited');

    fireEvent.blur(screen.getByRole('textbox'));
    expect(pod.writes()).toEqual([CATALOG, FILE_A]);
    expect(shownDescription(FILE_A)).toBe('A: old text edited');
  });
});

describe('EditableDescription on a Pod: a folder of another app that has an index.ttl', () => {
  const FOLDER = 'https://pod.example/private/';
  const FOLDER_INDEX = `${FOLDER}index.ttl`;
  const OTHER_APP_INDEX = indexTurtle(FOLDER_INDEX, 'Private', 'Z: its own text');

  beforeEach(() => {
    mockShowError.mockClear();
    pod = new Pod();
    pod.seed(CATALOG, `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix dcterms: <http://purl.org/dc/terms/> .
      <${CATALOG}> a dcat:Catalog ; dcat:dataset <${FOLDER_INDEX}> .
      <${FOLDER_INDEX}> a dcat:Dataset ; dcterms:title "Private" ; dcterms:description "old text" .
    `);
    pod.seed(FOLDER_INDEX, OTHER_APP_INDEX);
    pod.seed(`${FOLDER}taxes.pdf`, 'PDF');
    pod.seed(`${FOLDER}diary.txt`, 'TXT');
  });

  it('keeps the new description in the catalog row and leaves the folder\'s index.ttl untouched', async () => {
    const user = userEvent.setup();
    render(<EditableDescription metadataUri={FOLDER_INDEX} containerUri={FOLDER} catalogUri={CATALOG} catalogEntryUri={FOLDER_INDEX} initial="old text" />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'new text{Enter}');
    await waitFor(() => expect(shownDescription(FOLDER_INDEX)).toBe('new text'));
    await waitFor(() => expect(input).not.toBeDisabled());

    expect(pod.text(FOLDER_INDEX)).toBe(OTHER_APP_INDEX);
    expect(pod.writes()).toEqual([CATALOG]);
    expect(mockShowError).not.toHaveBeenCalled();
  });
});
