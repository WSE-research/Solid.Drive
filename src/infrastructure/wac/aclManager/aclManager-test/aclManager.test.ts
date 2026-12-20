
import { describe, it, expect, vi } from "vitest";
import { Parser } from "n3";
import {
  AclLinkMissingError,
  buildAclTurtle,
  buildListOnlyAclTurtle,
  buildResourceAclTurtle,
  discoverAclUri,
  ensureDiscoveryAccess,
  grantContainerReadAccess,
  mergeReadGrantsTurtle,
  readAclAgents,
  readAclDocument,
  readReadGrantAgents,
  hasOtherAccessRules,
  writeAcl,
  writeAclDocument,
  writeListOnlyAcl,
  writeResourceAcl,
  writeReadGrants,
} from '../aclManager-file/aclManager';

const ACL_NS = "http://www.w3.org/ns/auth/acl#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

function parseAclTurtle(turtle: string, baseIRI = "https://pod.example/.acl") {
  return new Parser({ baseIRI }).parse(turtle);
}

function getModesForAgent(turtle: string, agentWebId: string, baseIRI?: string): string[] {
  const quads = parseAclTurtle(turtle, baseIRI);
  const authSubjects = new Set(
    quads
      .filter((quad) => quad.predicate.value === RDF_TYPE && quad.object.value === `${ACL_NS}Authorization`)
      .map((quad) => quad.subject.value)
  );
  const modes: string[] = [];
  for (const subject of authSubjects) {
    const hasAgent = quads.some((quad) => quad.subject.value === subject && quad.predicate.value === `${ACL_NS}agent` && quad.object.value === agentWebId);
    if (!hasAgent) continue;
    quads
      .filter((quad) => quad.subject.value === subject && quad.predicate.value === `${ACL_NS}mode`)
      .forEach((quad) => modes.push(quad.object.value));
  }
  return modes;
}

const makeFetch = (responses: Record<string, { status: number; headers?: Record<string, string>; body?: string }>) =>
  vi.fn(async (url: RequestInfo, init?: RequestInit) => {
    const urlStr = url as string;
    const key = `${init?.method ?? "GET"} ${urlStr}`;
    const mockedResponse = responses[key] ?? responses[urlStr] ?? { status: 404 };
    return {
      ok: mockedResponse.status >= 200 && mockedResponse.status < 300,
      status: mockedResponse.status,
      headers: { get: (header: string) => mockedResponse.headers?.[header] ?? null },
      text: async () => mockedResponse.body ?? "",
    } as unknown as Response;
  });

describe("discoverAclUri", () => {
  it("parses absolute ACL URI from Link header", async () => {
    const mockFetch = makeFetch({
      "HEAD https://pod.example/file/": {
        status: 200,
        headers: { Link: '<https://pod.example/file/.acl>; rel="acl"' },
      },
    });
    const resolvedAclUri = await discoverAclUri("https://pod.example/file/", mockFetch);
    expect(resolvedAclUri).toBe("https://pod.example/file/.acl");
  });

  it("resolves relative ACL URI against container", async () => {
    const mockFetch = makeFetch({
      "HEAD https://pod.example/file/": {
        status: 200,
        headers: { Link: '<.acl>; rel="acl"' },
      },
    });
    const resolvedAclUri = await discoverAclUri("https://pod.example/file/", mockFetch);
    expect(resolvedAclUri).toBe("https://pod.example/file/.acl");
  });

  it("throws when no Link header present", async () => {
    const mockFetch = makeFetch({ "HEAD https://pod.example/file/": { status: 200 } });
    await expect(discoverAclUri("https://pod.example/file/", mockFetch)).rejects.toThrow("No ACL link header");
  });

  it("says by the kind of error that the server announces no ACL, and for which resource", async () => {
    const mockFetch = makeFetch({ "HEAD https://pod.example/file/": { status: 200, headers: { Link: '<http://www.w3.org/ns/ldp#Resource>; rel="type"' } } });
    const discovery = discoverAclUri("https://pod.example/file/", mockFetch);
    await expect(discovery).rejects.toBeInstanceOf(AclLinkMissingError);
    await expect(discovery).rejects.toMatchObject({ name: "AclLinkMissingError", resourceUri: "https://pod.example/file/" });
  });

  it("throws when HEAD request fails with non-2xx", async () => {
    const mockFetch = makeFetch({ "HEAD https://pod.example/file/": { status: 403 } });
    const discovery = discoverAclUri("https://pod.example/file/", mockFetch);
    await expect(discovery).rejects.toThrow("403");
    await expect(discovery).rejects.not.toBeInstanceOf(AclLinkMissingError);
  });
});

describe("readAclDocument", () => {
  it("returns the raw turtle text on 200", async () => {
    const turtle = buildAclTurtle("https://pod.example/file/", "https://owner.example/#me", []);
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 200, body: turtle } });
    expect(await readAclDocument("https://pod.example/file/.acl", mockFetch)).toBe(turtle);
  });

  it("returns null on 404", async () => {
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 404 } });
    expect(await readAclDocument("https://pod.example/file/.acl", mockFetch)).toBeNull();
  });

  it("throws on a non-404 error", async () => {
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 500 } });
    await expect(readAclDocument("https://pod.example/file/.acl", mockFetch)).rejects.toThrow("500");
  });
});

describe("writeAclDocument", () => {
  it("PUTs the turtle with a text/turtle content type", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/file/.acl": { status: 201 } });
    await writeAclDocument("https://pod.example/file/.acl", "<> a <#Foo> .", mockFetch);
    expect(mockFetch).toHaveBeenCalledWith("https://pod.example/file/.acl", {
      method: "PUT",
      headers: { "Content-Type": "text/turtle" },
      body: "<> a <#Foo> .",
    });
  });

  it("throws when the PUT fails", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/file/.acl": { status: 403 } });
    await expect(writeAclDocument("https://pod.example/file/.acl", "", mockFetch)).rejects.toThrow("403");
  });
});

describe("readAclAgents", () => {
  it("returns empty array when ACL file does not exist", async () => {
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 404 } });
    const resolvedAgents = await readAclAgents("https://pod.example/file/.acl", mockFetch);
    expect(resolvedAgents).toEqual([]);
  });

  it("parses shared agents from ACL turtle", async () => {
    const turtle = buildAclTurtle(
      "https://pod.example/file/",
      "https://owner.example/profile/card#me",
      ["https://alice.example/profile/card#me", "https://bob.example/profile/card#me"]
    );
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 200, body: turtle } });
    const resolvedAgents = await readAclAgents("https://pod.example/file/.acl", mockFetch);
    expect(resolvedAgents).toContain("https://alice.example/profile/card#me");
    expect(resolvedAgents).toContain("https://bob.example/profile/card#me");
    expect(resolvedAgents).not.toContain("https://owner.example/profile/card#me");
  });

  it("returns empty array when no read-only agents exist", async () => {
    const turtle = buildAclTurtle("https://pod.example/file/", "https://owner.example/profile/card#me", []);
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 200, body: turtle } });
    const resolvedAgents = await readAclAgents("https://pod.example/file/.acl", mockFetch);
    expect(resolvedAgents).toEqual([]);
  });

  it("throws when GET returns non-ok status other than 404", async () => {
    const mockFetch = makeFetch({ "https://pod.example/file/.acl": { status: 403 } });
    await expect(readAclAgents("https://pod.example/file/.acl", mockFetch)).rejects.toThrow("403");
  });
});

describe("buildAclTurtle", () => {
  it("grants the owner Read, Write, and Control over the container", () => {
    const turtle = buildAclTurtle("https://pod.example/file/", "https://owner.example/#me", []);
    const ownerModes = getModesForAgent(turtle, "https://owner.example/#me");
    expect(ownerModes).toContain(`${ACL_NS}Read`);
    expect(ownerModes).toContain(`${ACL_NS}Write`);
    expect(ownerModes).toContain(`${ACL_NS}Control`);
  });

  it("grants shared agents Read-only access without Write or Control", () => {
    const turtle = buildAclTurtle("https://pod.example/file/", "https://owner.example/#me", ["https://alice.example/#me"]);
    const aliceModes = getModesForAgent(turtle, "https://alice.example/#me");
    expect(aliceModes).toContain(`${ACL_NS}Read`);
    expect(aliceModes).not.toContain(`${ACL_NS}Write`);
    expect(aliceModes).not.toContain(`${ACL_NS}Control`);
  });
});

describe("buildResourceAclTurtle", () => {
  it("omits acl:default so access does not inherit to child resources, while still granting agents Read", () => {
    const turtle = buildResourceAclTurtle("https://pod.example/catalog.ttl", "https://owner.example/#me", ["https://alice.example/#me"]);
    const quads = parseAclTurtle(turtle);
    expect(quads.some((quad) => quad.predicate.value === `${ACL_NS}default`)).toBe(false);
    const aliceModes = getModesForAgent(turtle, "https://alice.example/#me");
    expect(aliceModes).toContain(`${ACL_NS}Read`);
  });
});

describe("writeAcl", () => {
  it("sends a PUT request to the ACL URI with text/turtle content-type header", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/file/.acl": { status: 201 } });
    await expect(
      writeAcl("https://pod.example/file/.acl", "https://pod.example/file/", "https://owner.example/#me", [], mockFetch)
    ).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith(
      "https://pod.example/file/.acl",
      expect.objectContaining({ method: "PUT", headers: expect.objectContaining({ "Content-Type": "text/turtle" }) })
    );
  });

  it("throws when PUT fails for container ACL", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/file/.acl": { status: 403 } });
    await expect(
      writeAcl("https://pod.example/file/.acl", "https://pod.example/file/", "https://owner.example/#me", [], mockFetch)
    ).rejects.toThrow("403");
  });
});

describe("writeResourceAcl", () => {
  it("sends a PUT request to the resource ACL URI with text/turtle content-type header", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/catalog.ttl.acl": { status: 201 } });
    await expect(
      writeResourceAcl("https://pod.example/catalog.ttl.acl", "https://pod.example/catalog.ttl", "https://owner.example/#me", [], mockFetch)
    ).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith(
      "https://pod.example/catalog.ttl.acl",
      expect.objectContaining({ method: "PUT", headers: expect.objectContaining({ "Content-Type": "text/turtle" }) })
    );
  });

  it("throws when PUT fails for resource ACL", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/catalog.ttl.acl": { status: 403 } });
    await expect(
      writeResourceAcl("https://pod.example/catalog.ttl.acl", "https://pod.example/catalog.ttl", "https://owner.example/#me", [], mockFetch)
    ).rejects.toThrow("403");
  });
});

// ─── discoverAclUri (additional cases) ───────────────────────────────────────

describe("discoverAclUri – additional cases", () => {
  it("throws when the resource URI is not an absolute URL", async () => {
    const mockFetch = makeFetch({});
    await expect(discoverAclUri("not-a-url", mockFetch)).rejects.toThrow(
      "ACL discovery requires an absolute resource URI"
    );
  });
});

// ─── buildListOnlyAclTurtle ───────────────────────────────────────────────────

describe("buildListOnlyAclTurtle", () => {
  const containerUri = "https://pod.example/my-app/";
  const ownerWebId = "https://owner.example/profile/card#me";
  const agentWebId = "https://alice.example/profile/card#me";

  it("grants the owner Read, Write, and Control", () => {
    const turtle = buildListOnlyAclTurtle(containerUri, ownerWebId, []);
    const ownerModes = getModesForAgent(turtle, ownerWebId);
    expect(ownerModes).toContain(`${ACL_NS}Read`);
    expect(ownerModes).toContain(`${ACL_NS}Write`);
    expect(ownerModes).toContain(`${ACL_NS}Control`);
  });

  it("grants the agent Read-only access", () => {
    const turtle = buildListOnlyAclTurtle(containerUri, ownerWebId, [agentWebId]);
    const agentModes = getModesForAgent(turtle, agentWebId);
    expect(agentModes).toContain(`${ACL_NS}Read`);
    expect(agentModes).not.toContain(`${ACL_NS}Write`);
    expect(agentModes).not.toContain(`${ACL_NS}Control`);
  });

  it("does NOT set acl:default for the agent so shared access does not inherit into child resources", () => {
    const turtle = buildListOnlyAclTurtle(containerUri, ownerWebId, [agentWebId]);
    const quads = parseAclTurtle(turtle, containerUri);
    const agentQuads = quads.filter(
      (quad) => quad.object.value === agentWebId
    );
    const agentSubjects = new Set(agentQuads.map((quad) => quad.subject.value));
    const hasDefault = quads.some(
      (quad) => agentSubjects.has(quad.subject.value) && quad.predicate.value === `${ACL_NS}default`
    );
    expect(hasDefault).toBe(false);
  });

  it("sets acl:default on the owner authorization so the owner retains access to child resources", () => {
    const turtle = buildListOnlyAclTurtle(containerUri, ownerWebId, []);
    const quads = parseAclTurtle(turtle, containerUri);
    const ownerSubjects = new Set(
      quads.filter((quad) => quad.object.value === ownerWebId).map((quad) => quad.subject.value)
    );
    const hasDefault = quads.some(
      (quad) => ownerSubjects.has(quad.subject.value) && quad.predicate.value === `${ACL_NS}default`
    );
    expect(hasDefault).toBe(true);
  });

  it("generates ACL entries for each agent when multiple agents are provided", () => {
    const bob = "https://bob.example/profile/card#me";
    const turtle = buildListOnlyAclTurtle(containerUri, ownerWebId, [agentWebId, bob]);
    expect(getModesForAgent(turtle, agentWebId)).toContain(`${ACL_NS}Read`);
    expect(getModesForAgent(turtle, bob)).toContain(`${ACL_NS}Read`);
  });
});

// ─── writeListOnlyAcl ─────────────────────────────────────────────────────────

describe("writeListOnlyAcl", () => {
  it("sends a PUT request to the list-only ACL URI with text/turtle content-type header", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/my-app/.acl": { status: 201 } });
    await expect(
      writeListOnlyAcl(
        "https://pod.example/my-app/.acl",
        "https://pod.example/my-app/",
        "https://owner.example/#me",
        [],
        mockFetch
      )
    ).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith(
      "https://pod.example/my-app/.acl",
      expect.objectContaining({ method: "PUT", headers: expect.objectContaining({ "Content-Type": "text/turtle" }) })
    );
  });

  it("throws when PUT fails for list-only ACL", async () => {
    const mockFetch = makeFetch({ "PUT https://pod.example/my-app/.acl": { status: 403 } });
    await expect(
      writeListOnlyAcl(
        "https://pod.example/my-app/.acl",
        "https://pod.example/my-app/",
        "https://owner.example/#me",
        [],
        mockFetch
      )
    ).rejects.toThrow("403");
  });
});

// ─── grantContainerReadAccess ─────────────────────────────────────────────────

describe("grantContainerReadAccess", () => {
  const containerUri = "https://pod.example/files/doc/";
  const aclUri = "https://pod.example/files/doc/.acl";
  const owner = "https://owner.example/#me";
  const contact = "https://alice.example/#me";

  function aclTurtleWith(agents: string[]): string {
    return buildAclTurtle(containerUri, owner, agents);
  }

  it("writes the contact into the container ACL when missing", async () => {
    const mockFetch = makeFetch({
      [`HEAD ${containerUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [aclUri]: { status: 200, body: aclTurtleWith([]) },
      [`PUT ${aclUri}`]: { status: 201 },
    });

    await grantContainerReadAccess(containerUri, owner, contact, mockFetch);

    const putBody = mockFetch.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PUT")?.[1] as RequestInit;
    expect(putBody.body).toContain(contact);
  });

  it("does not rewrite the ACL when the contact is already a grantee", async () => {
    const mockFetch = makeFetch({
      [`HEAD ${containerUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [aclUri]: { status: 200, body: aclTurtleWith([contact]) },
    });

    await grantContainerReadAccess(containerUri, owner, contact, mockFetch);

    const putCalls = mockFetch.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PUT");
    expect(putCalls).toHaveLength(0);
  });
});

// ─── ensureDiscoveryAccess ────────────────────────────────────────────────────

describe("ensureDiscoveryAccess", () => {
  const catalogUri = "https://pod.example/my-app/catalog.ttl";
  const catalogAclUri = "https://pod.example/my-app/catalog.ttl.acl";
  const appContainerUri = "https://pod.example/my-app/";
  const appAclUri = "https://pod.example/my-app/.acl";
  const owner = "https://owner.example/#me";
  const contact = "https://alice.example/#me";

  it("adds the contact to the catalog ACL (read-only) and to the app container ACL (list-only)", async () => {
    const mockFetch = makeFetch({
      [`HEAD ${catalogUri}`]: { status: 200, headers: { Link: `<${catalogAclUri}>; rel="acl"` } },
      [catalogAclUri]: { status: 200, body: buildResourceAclTurtle(catalogUri, owner, []) },
      [`PUT ${catalogAclUri}`]: { status: 201 },
      [`HEAD ${appContainerUri}`]: { status: 200, headers: { Link: `<${appAclUri}>; rel="acl"` } },
      [appAclUri]: { status: 200, body: buildListOnlyAclTurtle(appContainerUri, owner, []) },
      [`PUT ${appAclUri}`]: { status: 201 },
    });

    await ensureDiscoveryAccess(catalogUri, appContainerUri, owner, contact, mockFetch);

    const puts = mockFetch.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PUT");
    expect(puts.map((call) => call[0])).toEqual([catalogAclUri, appAclUri]);
    for (const call of puts) {
      expect((call[1] as RequestInit).body).toContain(contact);
    }
  });

  it("is idempotent — no PUTs when the contact already has discovery access", async () => {
    const mockFetch = makeFetch({
      [`HEAD ${catalogUri}`]: { status: 200, headers: { Link: `<${catalogAclUri}>; rel="acl"` } },
      [catalogAclUri]: { status: 200, body: buildResourceAclTurtle(catalogUri, owner, [contact]) },
      [`HEAD ${appContainerUri}`]: { status: 200, headers: { Link: `<${appAclUri}>; rel="acl"` } },
      [appAclUri]: { status: 200, body: buildListOnlyAclTurtle(appContainerUri, owner, [contact]) },
    });

    await ensureDiscoveryAccess(catalogUri, appContainerUri, owner, contact, mockFetch);

    const puts = mockFetch.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PUT");
    expect(puts).toHaveLength(0);
  });

  it("still attempts the app ACL when catalog ACL discovery fails", async () => {
    const mockFetch = makeFetch({
      [`HEAD ${catalogUri}`]: { status: 403 },
      [`HEAD ${appContainerUri}`]: { status: 200, headers: { Link: `<${appAclUri}>; rel="acl"` } },
      [appAclUri]: { status: 200, body: buildListOnlyAclTurtle(appContainerUri, owner, []) },
      [`PUT ${appAclUri}`]: { status: 201 },
    });

    await ensureDiscoveryAccess(catalogUri, appContainerUri, owner, contact, mockFetch);

    const puts = mockFetch.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PUT");
    expect(puts.map((call) => call[0])).toEqual([appAclUri]);
  });

  it("does not throw when both discovery writes fail", async () => {
    const mockFetch = makeFetch({
      [`HEAD ${catalogUri}`]: { status: 403 },
      [`HEAD ${appContainerUri}`]: { status: 403 },
    });

    await expect(
      ensureDiscoveryAccess(catalogUri, appContainerUri, owner, contact, mockFetch)
    ).resolves.toBeUndefined();
  });
});

describe("values that reach an ACL document", () => {
  const OWNER = "https://owner.example/profile/card#me";
  const ROOT = "https://owner.example/";
  const CONTAINER = "https://owner.example/my-solid-app/photo/";
  const CONTACT = "https://contact.example/profile/card#me";
  const INTRUDER = "https://evil.example/profile#me";
  // A value that ends its own IRI token and goes on with statements of its own.
  const BREAKOUT_RESOURCE =
    `${ROOT}#> ; <${ACL_NS}agent> <${INTRUDER}> ; <${ACL_NS}accessTo> <${ROOT}> ; ` +
    `<${ACL_NS}default> <${ROOT}> ; <urn:x:label> <https://x.example/holiday.jpg`;
  const BREAKOUT_AGENT =
    `${INTRUDER}> ; <${ACL_NS}mode> <${ACL_NS}Write>, <${ACL_NS}Control> ; <${ACL_NS}default> <${CONTAINER}> ; <urn:x:pad> <urn:x:pad`;

  const builders = [
    ["buildAclTurtle", buildAclTurtle],
    ["buildResourceAclTurtle", buildResourceAclTurtle],
    ["buildListOnlyAclTurtle", buildListOnlyAclTurtle],
  ] as const;

  it.each(builders)("%s refuses an agent that is not a plain http(s) IRI", (_name, build) => {
    expect(() => build(CONTAINER, OWNER, [CONTACT, BREAKOUT_AGENT])).toThrow("Invalid ACL agent WebID");
    expect(() => build(CONTAINER, OWNER, ["https://contact.example/profile card#me"])).toThrow("Invalid ACL agent WebID");
    expect(() => build(CONTAINER, OWNER, ["urn:example:contact"])).toThrow("Invalid ACL agent WebID");
  });

  it.each(builders)("%s refuses a resource that is not a plain http(s) IRI", (_name, build) => {
    expect(() => build(BREAKOUT_RESOURCE, OWNER, [CONTACT])).toThrow("Invalid ACL resource URI");
    expect(() => build(BREAKOUT_RESOURCE, OWNER, [])).toThrow("Invalid ACL resource URI");
  });

  it.each(builders)("%s refuses an owner that is not a plain http(s) IRI", (_name, build) => {
    expect(() => build(CONTAINER, `${OWNER}> <urn:x`, [CONTACT])).toThrow("Invalid ACL owner WebID");
  });

  // A server like any other: the fragment of a request URL never reaches it.
  function makePod() {
    const puts = new Map<string, string>();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      url.hash = "";
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        puts.set(url.href, String(init?.body));
        return new Response(null, { status: 205 });
      }
      if (method === "HEAD") {
        return new Response(null, { status: 200, headers: { Link: `<${url.href}.acl>; rel="acl"` } });
      }
      return new Response(null, { status: 404 });
    });
    return { fetch: fetch as unknown as typeof globalThis.fetch, puts };
  }

  it("grantContainerReadAccess writes no ACL for a resource value that carries statements of its own", async () => {
    const pod = makePod();

    await expect(grantContainerReadAccess(BREAKOUT_RESOURCE, OWNER, CONTACT, pod.fetch)).rejects.toThrow(
      "Invalid ACL resource URI",
    );
    expect(pod.puts.size).toBe(0);
  });

  it("grantContainerReadAccess writes no ACL for an agent value that carries statements of its own", async () => {
    const pod = makePod();

    await expect(grantContainerReadAccess(CONTAINER, OWNER, BREAKOUT_AGENT, pod.fetch)).rejects.toThrow(
      "Invalid ACL agent WebID",
    );
    expect(pod.puts.size).toBe(0);
  });

  it("ensureDiscoveryAccess writes neither ACL for an agent value that carries statements of its own", async () => {
    const pod = makePod();

    await ensureDiscoveryAccess(`${ROOT}catalog.ttl`, `${ROOT}my-solid-app/`, OWNER, BREAKOUT_AGENT, pod.fetch);

    expect(pod.puts.size).toBe(0);
  });

  it("gives a contact exactly Read on the container and nothing on any other resource", async () => {
    const pod = makePod();

    await grantContainerReadAccess(CONTAINER, OWNER, CONTACT, pod.fetch);

    expect([...pod.puts.keys()]).toEqual([`${CONTAINER}.acl`]);
    const written = pod.puts.get(`${CONTAINER}.acl`)!;
    expect(getModesForAgent(written, CONTACT, `${CONTAINER}.acl`)).toEqual([`${ACL_NS}Read`]);
    const targets = parseAclTurtle(written, `${CONTAINER}.acl`)
      .filter((quad) => [`${ACL_NS}accessTo`, `${ACL_NS}default`].includes(quad.predicate.value))
      .map((quad) => quad.object.value);
    expect(new Set(targets)).toEqual(new Set([CONTAINER]));
  });
});

// ─── mergeReadGrantsTurtle / writeReadGrants ──────────────────────────────────

describe("read grants that keep the other rules of an ACL document", () => {
  const ROOT = "https://pod.example/";
  const CONTAINER = `${ROOT}photos/holiday.png/`;
  const ACL_URI = `${CONTAINER}.acl`;
  const OWNER = `${ROOT}profile/card#me`;
  const ALICE = "https://alice.example/profile/card#me";
  const BOB = "https://bob.example/profile/card#me";
  const EDITOR = "https://editor.example/profile/card#me";
  const CONTAINER_SCOPE = { readersInherit: true, ownerInherits: true };
  const PREFIXES = `@prefix acl: <${ACL_NS}>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.`;

  // Rules another app or the owner set: public read, a group, a co-editor, and the owner.
  const OTHERS_RULES = `${PREFIXES}
<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.
<#team> a acl:Authorization; acl:agentGroup <https://pod.example/groups#team>; acl:accessTo <./>; acl:mode acl:Read.
<#editor> a acl:Authorization; acl:agent <${EDITOR}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.
<#read-0> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.
`;

  const statementsOf = (turtle: string, subject: string) =>
    parseAclTurtle(turtle, ACL_URI).filter((quad) => quad.subject.value === subject).map((quad) => `${quad.predicate.value} ${quad.object.value}`).sort();
  const authorizationsOf = (turtle: string) =>
    parseAclTurtle(turtle, ACL_URI).filter((quad) => quad.predicate.value === RDF_TYPE && quad.object.value === `${ACL_NS}Authorization`).map((quad) => quad.subject.value);

  it("keeps the public, group, co-editor, and owner rules as they were when it adds a reader", () => {
    const merged = mergeReadGrantsTurtle(OTHERS_RULES, ACL_URI, CONTAINER, OWNER, [ALICE, BOB], CONTAINER_SCOPE);

    for (const id of ["#public", "#team", "#editor", "#owner"]) {
      expect(statementsOf(merged, `${ACL_URI}${id}`), id).toEqual(statementsOf(OTHERS_RULES, `${ACL_URI}${id}`));
    }
    expect(getModesForAgent(merged, ALICE, ACL_URI)).toEqual([`${ACL_NS}Read`]);
    expect(getModesForAgent(merged, BOB, ACL_URI)).toEqual([`${ACL_NS}Read`]);
    expect(getModesForAgent(merged, OWNER, ACL_URI)).toHaveLength(3);
  });

  it("removes a reader who is no longer listed, and drops the grant that then applies to nobody", () => {
    const merged = mergeReadGrantsTurtle(OTHERS_RULES, ACL_URI, CONTAINER, OWNER, [], CONTAINER_SCOPE);

    expect(merged).not.toContain(ALICE);
    expect(authorizationsOf(merged)).not.toContain(`${ACL_URI}#read-0`);
    expect(getModesForAgent(merged, EDITOR, ACL_URI)).toEqual([`${ACL_NS}Read`, `${ACL_NS}Write`]);
  });

  it("keeps a class rule that also names an agent as it is, agent included, since Solid.drive writes no such rule", () => {
    const shared = `${PREFIXES}
<#signed-in> a acl:Authorization; acl:agent <${ALICE}>; acl:agentClass acl:AuthenticatedAgent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.
`;

    const merged = mergeReadGrantsTurtle(shared, ACL_URI, CONTAINER, OWNER, [], CONTAINER_SCOPE);

    expect(statementsOf(merged, `${ACL_URI}#signed-in`)).toEqual(statementsOf(shared, `${ACL_URI}#signed-in`));
  });

  describe("rules Solid.drive did not write", () => {
    const OWNER_RULE = `<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.`;

    it.each([
      ["a poster's Read and Append", `<#poster> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Append.`, "#poster"],
      ["an app's rule limited to an origin", `<#app> a acl:Authorization; acl:agent <${BOB}>; acl:origin <https://app.example>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`, "#app"],
      ["a list-only rule without acl:default", `<#list-0> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <./>; acl:mode acl:Read.`, "#list-0"],
      ["a public rule", `<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`, "#public"],
      ["a group rule", `<#team> a acl:Authorization; acl:agentGroup <https://pod.example/groups#team>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`, "#team"],
      ["a read rule for another resource", `<#other> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <../other/>; acl:default <../other/>; acl:mode acl:Read.`, "#other"],
    ])("keeps %s as it is, and does not list its agent as a reader", async (_label, rule, id) => {
      const document = `${PREFIXES}\n${rule}\n${OWNER_RULE}\n`;

      const merged = mergeReadGrantsTurtle(document, ACL_URI, CONTAINER, OWNER, [ALICE], CONTAINER_SCOPE);

      expect(statementsOf(merged, `${ACL_URI}${id}`)).toEqual(statementsOf(document, `${ACL_URI}${id}`));
      const agents = await readReadGrantAgents(ACL_URI, CONTAINER, CONTAINER_SCOPE, makeFetch({ [ACL_URI]: { status: 200, body: document } }));
      expect(agents).toEqual([]);
    });

    it("gives the agent of a list-only rule no read access to the container's content when someone else is granted access", async () => {
      const listOnly = `${PREFIXES}
<#list-0> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <./>; acl:mode acl:Read.
${OWNER_RULE}
`;
      const fetch = makeFetch({
        [`HEAD ${CONTAINER}`]: { status: 200, headers: { Link: `<${ACL_URI}>; rel="acl"` } },
        [ACL_URI]: { status: 200, body: listOnly },
        [`PUT ${ACL_URI}`]: { status: 205 },
      });

      await grantContainerReadAccess(CONTAINER, OWNER, ALICE, fetch);

      const put = fetch.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PUT")?.[1] as RequestInit;
      const quads = parseAclTurtle(String(put.body), ACL_URI);
      const bobsRules = new Set(quads.filter((quad) => quad.object.value === BOB).map((quad) => quad.subject.value));
      expect([...bobsRules]).toEqual([`${ACL_URI}#list-0`]);
      expect(quads.some((quad) => bobsRules.has(quad.subject.value) && quad.predicate.value === `${ACL_NS}default`)).toBe(false);
      expect(getModesForAgent(String(put.body), ALICE, ACL_URI)).toEqual([`${ACL_NS}Read`]);
    });

    it("keeps the owner's control when it lies in a rule of Read and Control only, with Write in another rule", () => {
      const split = `${PREFIXES}
<#owner-control> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Control.
<#owner-write> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Write.
`;

      const merged = mergeReadGrantsTurtle(split, ACL_URI, CONTAINER, OWNER, [BOB], CONTAINER_SCOPE);

      expect(statementsOf(merged, `${ACL_URI}#owner-control`)).toEqual(statementsOf(split, `${ACL_URI}#owner-control`));
      expect(new Set(getModesForAgent(merged, OWNER, ACL_URI))).toEqual(new Set([`${ACL_NS}Read`, `${ACL_NS}Write`, `${ACL_NS}Control`]));
      expect(getModesForAgent(merged, BOB, ACL_URI)).toEqual([`${ACL_NS}Read`]);
    });

    it("adds the owner's rule when no rule that stays gives the owner control", () => {
      // Shaped like the app's read grant, so it is rewritten; it gave the owner no control.
      const ownerReadsOnly = `${PREFIXES}
<#read-0> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.
`;

      const merged = mergeReadGrantsTurtle(ownerReadsOnly, ACL_URI, CONTAINER, OWNER, [], CONTAINER_SCOPE);

      expect(new Set(getModesForAgent(merged, OWNER, ACL_URI))).toEqual(new Set([`${ACL_NS}Read`, `${ACL_NS}Write`, `${ACL_NS}Control`]));
    });
  });

  describe("hasOtherAccessRules", () => {
    const OWNER_RULE = `<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.`;
    const READ_GRANT = `<#read-0> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`;
    const check = (rules: string) => hasOtherAccessRules(ACL_URI, CONTAINER, OWNER, CONTAINER_SCOPE, makeFetch({ [ACL_URI]: { status: 200, body: `${PREFIXES}\n${rules}\n` } }));

    it("finds none in a document of the owner's rule and the read grants the app writes", async () => {
      expect(await check(`${OWNER_RULE}\n${READ_GRANT}`)).toBe(false);
      expect(await check(OWNER_RULE)).toBe(false);
    });

    it("finds none when there is no document", async () => {
      expect(await hasOtherAccessRules(ACL_URI, CONTAINER, OWNER, CONTAINER_SCOPE, makeFetch({}))).toBe(false);
    });

    it.each([
      ["an origin-limited rule", `<#app> a acl:Authorization; acl:agent <${BOB}>; acl:origin <https://app.example>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`],
      ["a list-only rule", `<#list-0> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <./>; acl:mode acl:Read.`],
      ["a Read and Append rule", `<#poster> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Append.`],
      ["a read rule with an extra statement", `<#read-1> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read; <http://www.w3.org/2000/01/rdf-schema#label> "Bob".`],
      ["a read rule that spells the resource differently", `<#read-1> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <https://pod.example/photos/holiday%2Epng/>; acl:default <https://pod.example/photos/holiday%2Epng/>; acl:mode acl:Read.`],
      ["a public rule", `<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`],
      ["a group rule", `<#team> a acl:Authorization; acl:agentGroup <https://pod.example/groups#team>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`],
      ["a co-editor's rule", `<#editor> a acl:Authorization; acl:agent <${EDITOR}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write.`],
      ["a rule that names the owner and another agent", `<#both> a acl:Authorization; acl:agent <${OWNER}>, <${BOB}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write.`],
      ["a rule that names no agent", `<#nobody> a acl:Authorization; acl:accessTo <./>; acl:mode acl:Read.`],
    ])("finds %s next to the owner's rule and a read grant", async (_label, rule) => {
      expect(await check(`${OWNER_RULE}\n${READ_GRANT}\n${rule}`)).toBe(true);
    });
  });

  it("lists the agents of the read grants the app writes, for the scope they were written with", async () => {
    const catalogAcl = `${PREFIXES}
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:mode acl:Read, acl:Write, acl:Control.
<#read-0> a acl:Authorization; acl:agent <${ALICE}>, <${BOB}>; acl:accessTo <./>; acl:mode acl:Read.
<#read-1> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <./>; acl:mode acl:Read.
`;
    const fetch = makeFetch({ [ACL_URI]: { status: 200, body: catalogAcl } });

    expect(await readReadGrantAgents(ACL_URI, CONTAINER, { readersInherit: false, ownerInherits: false }, fetch)).toEqual([ALICE, BOB]);
    expect(await readReadGrantAgents(ACL_URI, CONTAINER, CONTAINER_SCOPE, fetch)).toEqual([]);
    expect(await readReadGrantAgents(ACL_URI, CONTAINER, CONTAINER_SCOPE, makeFetch({}))).toEqual([]);
  });

  it("adds the owner's rule when no rule of the document gives the owner control", () => {
    const publicOnly = `${PREFIXES}
<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:mode acl:Read.
`;

    const merged = mergeReadGrantsTurtle(publicOnly, ACL_URI, CONTAINER, OWNER, [BOB], CONTAINER_SCOPE);

    expect(new Set(getModesForAgent(merged, OWNER, ACL_URI))).toEqual(new Set([`${ACL_NS}Read`, `${ACL_NS}Write`, `${ACL_NS}Control`]));
    expect(statementsOf(merged, `${ACL_URI}#public`)).toEqual(statementsOf(publicOnly, `${ACL_URI}#public`));
  });

  it("gives a new grant an id that no rule of the document uses", () => {
    const readZeroIsPublic = `${PREFIXES}
<#read-0> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:mode acl:Read.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.
`;

    const merged = mergeReadGrantsTurtle(readZeroIsPublic, ACL_URI, CONTAINER, OWNER, [BOB], CONTAINER_SCOPE);

    expect(statementsOf(merged, `${ACL_URI}#read-0`)).toEqual(statementsOf(readZeroIsPublic, `${ACL_URI}#read-0`));
    expect(statementsOf(merged, `${ACL_URI}#read-1`)).toContain(`${ACL_NS}agent ${BOB}`);
  });

  it("builds only the owner's rule and the read grants when there is no document", () => {
    expect(mergeReadGrantsTurtle(null, ACL_URI, CONTAINER, OWNER, [BOB], CONTAINER_SCOPE)).toBe(buildAclTurtle(CONTAINER, OWNER, [BOB]));
    expect(mergeReadGrantsTurtle(null, ACL_URI, CONTAINER, OWNER, [BOB], { readersInherit: false, ownerInherits: false }))
      .toBe(buildResourceAclTurtle(CONTAINER, OWNER, [BOB]));
  });

  it("writeReadGrants reads the current document and writes it back with the new readers", async () => {
    const mockFetch = makeFetch({
      [ACL_URI]: { status: 200, body: OTHERS_RULES },
      [`PUT ${ACL_URI}`]: { status: 205 },
    });

    await writeReadGrants(ACL_URI, CONTAINER, OWNER, [BOB], CONTAINER_SCOPE, mockFetch);

    const put = mockFetch.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PUT")?.[1] as RequestInit;
    expect(statementsOf(String(put.body), `${ACL_URI}#public`)).toEqual(statementsOf(OTHERS_RULES, `${ACL_URI}#public`));
    expect(getModesForAgent(String(put.body), BOB, ACL_URI)).toEqual([`${ACL_NS}Read`]);
    expect(String(put.body)).not.toContain(ALICE);
  });

  it("refuses a document that is no Turtle instead of replacing it", () => {
    expect(() => mergeReadGrantsTurtle("<#a> a <", ACL_URI, CONTAINER, OWNER, [BOB], CONTAINER_SCOPE)).toThrow();
  });
});

