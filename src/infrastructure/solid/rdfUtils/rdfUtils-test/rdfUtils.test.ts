import { describe, it, expect, vi, afterEach } from "vitest";
import { DataFactory, Writer } from "n3";
import { assertSafeIri, isSafeIri, serializeTurtle } from '../rdfUtils-file/rdfUtils';

const { quad, namedNode, literal } = DataFactory;

describe("rdfUtils", () => {
  describe("serializeTurtle", () => {
    it("serializes an empty array to an empty turtle string", () => {
      const result = serializeTurtle([]);
      expect(result).toBe("");
    });

    it("serializes a single quad to turtle format", () => {
      const quads = [
        quad(
          namedNode("http://example.org/subject"),
          namedNode("http://example.org/predicate"),
          literal("object")
        ),
      ];
      const result = serializeTurtle(quads);
      expect(result).toContain("<http://example.org/subject>");
      expect(result).toContain("<http://example.org/predicate>");
      expect(result).toContain('"object"');
    });

    it("serializes multiple quads to turtle format", () => {
      const quads = [
        quad(
          namedNode("http://example.org/alice"),
          namedNode("http://xmlns.com/foaf/0.1/name"),
          literal("Alice")
        ),
        quad(
          namedNode("http://example.org/alice"),
          namedNode("http://xmlns.com/foaf/0.1/knows"),
          namedNode("http://example.org/bob")
        ),
      ];
      const result = serializeTurtle(quads);
      expect(result).toContain("<http://example.org/alice>");
      expect(result).toContain('"Alice"');
      expect(result).toContain("<http://example.org/bob>");
    });

    it("uses custom prefixes when provided", () => {
      const quads = [
        quad(
          namedNode("http://xmlns.com/foaf/0.1/Person"),
          namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
          namedNode("http://www.w3.org/2000/01/rdf-schema#Class")
        ),
      ];
      const prefixes = {
        foaf: "http://xmlns.com/foaf/0.1/",
        rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
        rdfs: "http://www.w3.org/2000/01/rdf-schema#",
      };
      const result = serializeTurtle(quads, prefixes);
      expect(result).toContain("@prefix foaf:");
      expect(result).toContain("@prefix rdf:");
      expect(result).toContain("@prefix rdfs:");
      expect(result).toContain("foaf:Person");
      // N3 writer uses 'a' as shorthand for rdf:type
      expect(result).toMatch(/foaf:Person\s+a\s+rdfs:Class/);
      expect(result).toContain("rdfs:Class");
    });

    it("serializes blank node subjects using _: notation", () => {
      const { blankNode } = DataFactory;
      const quads = [
        quad(
          blankNode("b1"),
          namedNode("http://xmlns.com/foaf/0.1/name"),
          literal("Anonymous")
        ),
      ];
      const result = serializeTurtle(quads);
      expect(result).toContain("_:");
      expect(result).toContain('"Anonymous"');
    });

    it("serializes language-tagged literals with @lang notation", () => {
      const quads = [
        quad(
          namedNode("http://example.org/doc"),
          namedNode("http://purl.org/dc/terms/title"),
          literal("Hello", "en")
        ),
      ];
      const result = serializeTurtle(quads);
      expect(result).toContain('"Hello"@en');
    });

    it("serializes typed literals preserving their subject, predicate, and value", () => {
      const quads = [
        quad(
          namedNode("http://example.org/person"),
          namedNode("http://example.org/age"),
          literal("30", namedNode("http://www.w3.org/2001/XMLSchema#integer"))
        ),
      ];
      const result = serializeTurtle(quads);
      // N3 writer may simplify xsd:integer literals to just the number
      expect(result).toContain("30");
      expect(result).toContain("http://example.org/person");
      expect(result).toContain("http://example.org/age");
    });

    describe("IRIs Turtle cannot carry", () => {
      const subject = namedNode("http://example.org/subject");
      const predicate = namedNode("http://example.org/predicate");
      const object = namedNode("http://example.org/object");
      const backslash = String.fromCharCode(92);
      const forbidden = [" ", "<", ">", '"', "{", "}", "|", "^", "`", backslash, String.fromCharCode(9), String.fromCharCode(10)];

      it.each(forbidden)("refuses an IRI that contains %j", (character) => {
        const iri = namedNode(`http://example.org/a${character}b`);

        expect(() => serializeTurtle([quad(iri, predicate, object)])).toThrow("Refusing to serialize an IRI");
        expect(() => serializeTurtle([quad(subject, iri, object)])).toThrow("Refusing to serialize an IRI");
        expect(() => serializeTurtle([quad(subject, predicate, iri)])).toThrow("Refusing to serialize an IRI");
      });

      it("refuses such an IRI as the datatype of a literal", () => {
        const datatype = namedNode("http://example.org/type> <http://example.org/extra");

        expect(() => serializeTurtle([quad(subject, predicate, literal("1", datatype))])).toThrow(
          "Refusing to serialize an IRI",
        );
      });

      it("writes nothing of a value that tries to add statements of its own", () => {
        const breakout = namedNode("http://example.org/x> ; <http://example.org/admin> <http://example.org/y");

        expect(() => serializeTurtle([quad(subject, predicate, breakout)])).toThrow("Refusing to serialize an IRI");
      });

      it("accepts relative IRIs and IRIs with percent-encoded or non-ASCII characters", () => {
        const quads = [
          quad(namedNode(""), predicate, namedNode("#owner")),
          quad(subject, predicate, namedNode("http://example.org/a%20b/%3Cc%3E")),
          quad(subject, predicate, namedNode("http://example.org/übersicht")),
        ];

        expect(() => serializeTurtle(quads)).not.toThrow();
      });
    });

    describe("when the writer misbehaves", () => {
      afterEach(() => {
        vi.restoreAllMocks();
      });

      it("returns an empty string when the writer finishes without a result", () => {
        vi.spyOn(Writer.prototype, "end").mockImplementation((done) => {
          done?.(null, undefined as unknown as string);
        });

        expect(serializeTurtle([])).toBe("");
      });

      it("throws the error the writer reports", () => {
        const writerError = new Error("serialization failed");
        vi.spyOn(Writer.prototype, "end").mockImplementation((done) => {
          done?.(writerError, "");
        });

        expect(() => serializeTurtle([])).toThrow(writerError);
      });
    });
  });
});

describe("isSafeIri / assertSafeIri", () => {
  const backslash = String.fromCharCode(92);

  it.each([
    "https://alice.example/profile/card#me",
    "http://localhost:3001/alice/my-solid-app/photo.png/",
    "https://pod.example/a%20b/?q=1&r=2",
  ])("accepts %s", (iri) => {
    expect(isSafeIri(iri)).toBe(true);
    expect(() => assertSafeIri(iri, "value")).not.toThrow();
  });

  it.each([
    ["an empty string", ""],
    ["a relative IRI", "profile/card#me"],
    ["another scheme", "urn:example:alice"],
    ["a space", "https://alice.example/my file"],
    ["a line break", "https://alice.example/a" + String.fromCharCode(10) + "b"],
    ["a closing angle bracket", "https://alice.example/#> ; <urn:x> <urn:y"],
    ["an opening angle bracket", "https://alice.example/<x"],
    ["a double quote", 'https://alice.example/"x'],
    ["braces", "https://alice.example/{x}"],
    ["a pipe", "https://alice.example/a|b"],
    ["a caret", "https://alice.example/a^b"],
    ["a backtick", "https://alice.example/a`b"],
    ["a backslash", `https://alice.example/a${backslash}b`],
  ])("refuses %s", (_label, iri) => {
    expect(isSafeIri(iri)).toBe(false);
    expect(() => assertSafeIri(iri, "contact WebID")).toThrow("Invalid contact WebID");
  });
});
