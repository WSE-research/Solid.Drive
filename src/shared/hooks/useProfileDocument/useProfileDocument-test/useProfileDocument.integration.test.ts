/**
 * Runs the two profile hooks together against the real LDO dataset, with
 * only the network replaced: a profile loaded with `useProfileDocument` must
 * be the profile `useProfileFacts` reads, whatever the WebID looks like.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { dataset } from "@ldo/solid-react";
import { useProfileDocument } from "../useProfileDocument-file/useProfileDocument";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";

const profile = (subject: string) => `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
${subject} a foaf:Person ; foaf:name "Alice" ; pim:storage <https://pod.example/alice/> ;
  foaf:knows <https://bob.example/profile/card#me> .
`;

let documents: Record<string, string>;
let requested: string[];

const network = (async (input: RequestInfo | URL) => {
  // A fragment never reaches a server.
  const url = String(input).split("#")[0];
  requested.push(url);
  const body = documents[url];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}) as typeof fetch;

/** What a component does to show a profile: load it, read it. */
function useLoadedProfile(webId: string) {
  useProfileDocument(webId);
  return useProfileFacts(webId);
}

describe("a profile loaded with useProfileDocument is the profile useProfileFacts reads", () => {
  beforeEach(() => {
    documents = {};
    requested = [];
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: network });
  });

  const shapes: { shape: string; webId: string; document: string; subject: string }[] = [
    {
      shape: "a document with a fragment",
      webId: "https://alice.example/profile/card#me",
      document: "https://alice.example/profile/card",
      subject: "<#me>",
    },
    {
      shape: "no fragment",
      webId: "https://id.example/alice",
      document: "https://id.example/alice",
      subject: "<>",
    },
    {
      shape: "a document that is the root container",
      webId: "https://alice.example/#me",
      document: "https://alice.example/",
      subject: "<#me>",
    },
    {
      shape: "a document that is a container below the root",
      webId: "https://ruben.example/profile/#me",
      document: "https://ruben.example/profile/",
      subject: "<#me>",
    },
    {
      shape: "a document address with a query",
      webId: "https://id.example/profile?user=alice#me",
      document: "https://id.example/profile?user=alice",
      subject: "<#me>",
    },
    {
      shape: "host in upper case and default port, named in that spelling by the document",
      webId: "https://Alice.Example:443/profile/card#me",
      document: "https://alice.example/profile/card",
      subject: "<https://Alice.Example:443/profile/card#me>",
    },
    {
      shape: "host in upper case and a document that is a container",
      webId: "https://Alice.Example/#me",
      document: "https://alice.example/",
      subject: "<#me>",
    },
  ];

  it.each(shapes)("$shape: $webId", async ({ webId, document, subject }) => {
    documents[document] = profile(subject);

    const { result } = renderHook(() => useLoadedProfile(webId));

    await waitFor(() => expect(result.current?.name).toBe("Alice"));
    expect(result.current).toEqual({
      webId,
      documentUri: document,
      name: "Alice",
      knows: ["https://bob.example/profile/card#me"],
      storage: ["https://pod.example/alice/"],
      catalogOnWebId: false,
    });
    expect(requested).toEqual([document]);
  });

  it("a component that loaded the same profile earlier under the WebID's document address shares it", async () => {
    const webId = "https://alice.example/#me";
    documents["https://alice.example/"] = profile("<#me>");

    const first = renderHook(() => useLoadedProfile(webId));
    await waitFor(() => expect(first.result.current?.name).toBe("Alice"));
    const second = renderHook(() => useLoadedProfile(webId));

    expect(second.result.current?.name).toBe("Alice");
    expect(requested).toEqual(["https://alice.example/"]);
  });
});
