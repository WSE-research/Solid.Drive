import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { dataset } from "@ldo/solid-react";
import { DataFactory } from "n3";
import type { DatasetCore } from "@rdfjs/types";
import { ownStatementsOf } from "@/infrastructure/solid/ownStatements";
import { useDocumentFacts } from "../useDocumentFacts-file/useDocumentFacts";

// Runs against the real LDO dataset; statements are put into its graphs
// directly, which is all the hook listens to.

const { namedNode, literal, quad } = DataFactory;

const LABEL = namedNode("http://www.w3.org/2000/01/rdf-schema#label");
const DOC = "https://alice.example/notes/one";
const OTHER_DOC = "https://other.example/profile";

interface Labels {
  resourceUri: string;
  labels: string[];
}

let reads = 0;
/** A reader with a stable identity, as the hook asks for. */
const readLabels = (data: DatasetCore, resourceUri: string): Labels | undefined => {
  reads += 1;
  const own = ownStatementsOf(data, resourceUri);
  return own ? { resourceUri, labels: own.literals(LABEL) } : undefined;
};

const stateIn = (graph: string, subject: string, label: string) =>
  act(() => {
    dataset.add(quad(namedNode(subject), LABEL, literal(label), namedNode(graph)));
  });

const graphOf = (uri: string): [null, null, null, ReturnType<typeof namedNode>] => [null, null, null, namedNode(uri)];

describe("useDocumentFacts", () => {
  beforeEach(() => {
    reads = 0;
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
  });

  it("returns undefined without a resource URI and does not call the reader", () => {
    expect(renderHook(() => useDocumentFacts(undefined, readLabels)).result.current).toBeUndefined();
    expect(renderHook(() => useDocumentFacts(null, readLabels)).result.current).toBeUndefined();
    expect(reads).toBe(0);
  });

  it("returns undefined when the reader finds nothing to read", () => {
    expect(renderHook(() => useDocumentFacts("urn:uuid:1234", readLabels)).result.current).toBeUndefined();
  });

  it("returns what the reader finds and follows the document as it changes", () => {
    const { result } = renderHook(() => useDocumentFacts(DOC, readLabels));
    expect(result.current).toEqual({ resourceUri: DOC, labels: [] });

    stateIn(DOC, DOC, "first");
    expect(result.current).toEqual({ resourceUri: DOC, labels: ["first"] });

    stateIn(DOC, DOC, "second");
    expect(result.current?.labels).toEqual(["first", "second"]);
  });

  it("keeps the same object when another document changes", () => {
    const { result } = renderHook(() => useDocumentFacts(DOC, readLabels));
    stateIn(DOC, DOC, "first");
    const before = result.current;
    const readsBefore = reads;

    stateIn(OTHER_DOC, DOC, "from elsewhere");

    expect(result.current).toBe(before);
    expect(reads).toBe(readsBefore);
  });

  it("keeps the same object when the document changes without changing the facts", () => {
    const { result } = renderHook(() => useDocumentFacts(DOC, readLabels));
    stateIn(DOC, DOC, "first");
    const before = result.current;

    stateIn(DOC, `${DOC}#something-else`, "not about the resource");

    expect(result.current).toBe(before);
  });

  it("listens to both graphs that can hold the resource's own document", () => {
    const webId = "https://alice.example/#me";
    const { result, unmount } = renderHook(() => useDocumentFacts(webId, readLabels));
    expect(dataset.listenerCount(graphOf("https://alice.example/"))).toBe(1);
    expect(dataset.listenerCount(graphOf(webId))).toBe(1);

    stateIn(webId, webId, "loaded under the WebID");
    expect(result.current?.labels).toEqual(["loaded under the WebID"]);

    unmount();
    expect(dataset.listenerCount(graphOf("https://alice.example/"))).toBe(0);
    expect(dataset.listenerCount(graphOf(webId))).toBe(0);
  });

  it("shares one dataset listener between all readers of a document", () => {
    const readers = Array.from({ length: 12 }, () => renderHook(() => useDocumentFacts(DOC, readLabels)));
    expect(dataset.listenerCount(graphOf(DOC))).toBe(1);

    stateIn(DOC, DOC, "first");
    for (const reader of readers) expect(reader.result.current?.labels).toEqual(["first"]);

    readers.slice(1).forEach((reader) => reader.unmount());
    expect(dataset.listenerCount(graphOf(DOC))).toBe(1);
    readers[0].unmount();
    expect(dataset.listenerCount(graphOf(DOC))).toBe(0);
  });

  it("follows the resource URI it is given", () => {
    const second = "https://alice.example/notes/two";
    stateIn(DOC, DOC, "one");
    stateIn(second, second, "two");
    const { result, rerender } = renderHook(
      ({ uri }: { uri: string | undefined }) => useDocumentFacts(uri, readLabels),
      { initialProps: { uri: DOC as string | undefined } },
    );
    expect(result.current?.labels).toEqual(["one"]);

    rerender({ uri: second });
    expect(result.current?.labels).toEqual(["two"]);
    expect(dataset.listenerCount(graphOf(DOC))).toBe(0);

    rerender({ uri: undefined });
    expect(result.current).toBeUndefined();
    expect(dataset.listenerCount(graphOf(second))).toBe(0);
  });
});
