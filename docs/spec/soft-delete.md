# Solid.Drive Soft Delete and Catalog Data Model

**Version:** 0.12.0

**Status:** Draft for review. Complete, but not yet stable: terms and rules may change before version 1.0.0 (Section 2).

**Date:** 2027-01-02

**Editors:** Andreas Both, Parnian Hajian (to be confirmed in review)

**Latest version:** <https://github.com/WSE-research/Solid.Drive/blob/main/docs/spec/soft-delete.md>

**Defines:** the trash vocabulary <https://purl.org/solid-drive/trash#> ([trash.ttl](trash.ttl)), the shapes <https://purl.org/solid-drive/shapes#> ([shapes.ttl](shapes.ttl)), and the specification IRI <https://purl.org/solid-drive/spec>, which a catalog names as its marker (Section 5.5). Reuses the catalog vocabulary <https://purl.org/solid-drive/catalog#> ([public/vocab/solid-drive-catalog.ttl](../../public/vocab/solid-drive-catalog.ttl), version 1.2.0) unchanged.

**Implementations described:** Solid.Drive, main at commit `6a65290` (release 2.4.5 plus a dependency update and the fix for #244); Solid.Sync at commit `fb4a118` (release 2.1.2 plus one fix), as far as it reads and writes the same documents. Section 5.5 and the rules I12, I13, and R6 follow Solid.Drive's fixes for issues #234 and #235, which the Solid.Drive commit contains and the Solid.Sync commit does not (KG11).

**License:** the vocabulary, the shapes, and this text are published under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), like the catalog vocabulary.

## Abstract

The Solid Protocol offers only an irreversible delete. This specification defines how a Solid Pod keeps the deleted state of files and folders as Linked Data, so that every client that uses the Pod can recognize a deleted item, check it, restore it, and purge it. It specifies four kinds of documents (the resource description of a file, the catalog and its rows, the tombstone of a trash entry, and the deletion log), SHACL shapes for them, a lifecycle from active through trashed to restored or purged, and invariants that every client must keep so that a deletion never loses content and a stale write cannot undo it, using nothing but the Solid Protocol. Established vocabularies carry almost everything; four terms are defined here.

## Contents

1. [Introduction](#1-introduction)
2. [Versioning and citation](#2-versioning-and-citation)
3. [Conformance](#3-conformance)
4. [Terminology](#4-terminology)
5. [Documents](#5-documents)
6. [Vocabulary](#6-vocabulary)
7. [Lifecycle](#7-lifecycle)
8. [Invariants](#8-invariants)
9. [Namespace migration](#9-namespace-migration)
10. [Checking a document](#10-checking-a-document)
11. [Known gaps](#11-known-gaps)
12. [Open questions](#12-open-questions)
13. [Change log](#13-change-log)
14. [References](#14-references)

## 1. Introduction

Solid.Drive is a Web file manager that runs entirely in the browser and keeps files in a Solid Pod. When a user deletes a file or folder, Solid.Drive moves it into a trash in the same Pod instead of deleting it, so that it can be restored until its retention period ends. Solid.Sync, a synchronization client built separately, reads and writes the same documents on the same Pod. The two clients never talk to each other: they meet only in these documents, so the documents and the rules for changing them are the contract between them. This specification writes that contract down so that a third client can join, and so that the shapes can check what any client writes.

The model goes back to the soft-deletion design of Parnian Hajian's thesis [HAJIAN], which Solid.Drive implements. The contract that Solid.Sync relies on is listed in its repository as `SOLID_DRIVE_CONTRACT.md` [SYNC-CONTRACT]; this specification covers the same documents and states what that list leaves implicit.

In scope: the layout of the documents in the Pod (Section 5), what each document says and in which terms (Sections 5 and 6), the transitions between active, trashed, restored, and purged (Section 7), the rules every client keeps when it changes these documents (Section 8), and the migration of the trash terms to a namespace that resolves (Section 9).

Out of scope: how a client presents the trash, how it discovers the storage root and the owner's WebID, sharing between users (Solid.Drive's per-contact shared catalogs), and Access Control Policies (ACP). Only Web Access Control (WAC) [WAC] is covered.

Sections 11 and 12 are informative: they list where the two implementations do not yet meet this specification, and the decisions this version leaves to the maintainers.

## 2. Versioning and citation

This specification, its vocabulary, and its shapes carry one version number, following Semantic Versioning 2.0.0 [SEMVER]. The vocabulary states it as `owl:versionInfo` with the version IRI `https://purl.org/solid-drive/trash/<version>`, and the shapes as `owl:versionInfo` with `https://purl.org/solid-drive/shapes/<version>`. A test (Section 10) fails if the three disagree. The term IRIs themselves never carry a version. The specification as a whole is `https://purl.org/solid-drive/spec`, the marker of a catalog (Section 5.5), and a version of it is `https://purl.org/solid-drive/spec/<version>`.

Rules for changing the version:

- Before 1.0.0, a minor version (0.10.0, 0.11.0, ...) may change or remove terms and MUST-level rules. Every such change is listed in the change log (Section 13).
- From 1.0.0 on, a major version is needed for an incompatible change: removing or redefining a term, or a new MUST-level rule that documents conforming to the previous version would violate. A minor version adds compatible things, such as an optional term or a SHOULD-level rule. A patch version fixes wording and examples only.

This version is 0.12.0 and not 1.0.0-draft, for three reasons. First, a 1.0.0 would promise a stable contract, but two decisions that change terms are still open (Section 12: the property for the former location, and a content digest). Second, neither client writes the specified trash namespace yet, and Solid.Drive's own `index.ttl` does not conform (Section 11, KG4), so a 1.0.0 would describe a contract that no client meets. Third, a 0.x version can take further reviewed drafts (0.9.1, 0.10.0) in a plain order, whereas a pre-release label such as `1.0.0-draft` announces that the content of 1.0.0 is already fixed. The version becomes 1.0.0 when the review is done, the open questions of Section 12 are decided, both clients read both trash namespaces (Section 9), the `https://purl.org/solid-drive/trash` PURL resolves, and the gaps KG4 and KG5 are fixed or the rules revised.

Cite a released version, not the main branch. Each release of the repository receives a DOI from Zenodo; until then the DOI below is a placeholder.

```bibtex
@techreport{soliddrive-softdelete-spec,
  author      = {Both, Andreas and Hajian, Parnian},
  title       = {Solid.Drive Soft Delete and Catalog Data Model, Version 0.12.0},
  institution = {WSE Research, HTWK Leipzig},
  type        = {Specification},
  year        = {2027},
  url         = {https://github.com/WSE-research/Solid.Drive/blob/main/docs/spec/soft-delete.md},
  doi         = {10.5281/zenodo.TBD}
}
```

## 3. Conformance

The key words MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD NOT, RECOMMENDED, NOT RECOMMENDED, MAY, and OPTIONAL in this document are to be interpreted as described in BCP 14 [RFC2119] [RFC8174] when, and only when, they appear in all capitals, as shown here. Notes, examples, and Sections 11 and 12 are informative; everything else is normative.

There are three conformance classes:

- A **document** conforms if checking it in its role, as Section 10 describes, reports no result of severity `sh:Violation` and breaks none of the rules checked in code. Results of severity `sh:Warning` mark a SHOULD that the document does not meet.
- A **writer** is a client that changes any of the documents. A conforming writer writes only conforming documents, follows the layout of Section 5, makes only the transitions of Section 7, and keeps the invariants I1 to I14 of Section 8.
- A **reader** is a client that reads them. A conforming reader keeps the rules R1 to R6 of Section 8, the reading rules of Section 5.5, and those of Section 9.

## 4. Terminology

- **Pod, storage root**: a Solid Pod, and its top container: the container typed `pim:Storage`, which the owner's WebID profile names with `pim:storage`.
- **Owner**: an agent that the access rule of the storage root grants `acl:Control`.
- **Client**: an application that reads or writes the Pod on behalf of a user, such as Solid.Drive or Solid.Sync.
- **Item**: a file or a folder.
- **File container, binary**: a file is stored in a container of its own (the file container), which holds the file's content (the binary) and its resource description.
- **Resource description**: the document `index.ttl` in a file container, which describes the file (Section 5.1).
- **Catalog, row**: a DCAT catalog document that lists items; each item it lists is one row, identified by an IRI (Section 5.2). A Pod has a main catalog and a trash catalog; a trashed folder keeps a catalog snapshot.
- **Tag**: a UUID that a row receives when it is added and keeps until it is removed (`sd:tag`). It tells a new row from a stale re-addition of a removed one.
- **Deletion log**: the document next to a catalog that records the tag of each removed row with the time of removal (Section 5.4).
- **Trash, trash entry, entry ID**: the container `trash/` at the storage root; one container `trash/<id>/` per trashed item, where the entry ID is a fresh UUID.
- **Payload**: the copy of the trashed content in a trash entry: the binary for a file (`payload`), the copied subtree for a folder (`payload/`).
- **Tombstone**: the document `tombstone.ttl` in a trash entry, which says what was deleted, from where, when, and until when it is kept (Section 5.3).
- **Access-rule snapshot**: `acl-snapshot.ttl`, a byte copy of the access-control document that the trashed item had of its own.
- **Retention period**: how long a trash entry is kept before it may be purged; Solid.Drive uses 30 days.
- **Shared document**: a document that more than one client changes: a catalog, the trash catalog, a deletion log.
- **Validator**: an `ETag` or `Last-Modified` value that a server sends with a representation [RFC9110]. An entity tag is weak if it starts with `W/`, otherwise strong.

## 5. Documents

### 5.0 Layout on the Pod

URLs are relative to the storage root. `<parent>` is a container, `<name>` an item name, and `<id>` an entry ID.

| Resource | URL | Written by | Role in Section 10 |
|---|---|---|---|
| File container | `<parent><slug>/` | upload | (none) |
| Binary | `<parent><slug>/<name>`, the name percent-encoded once | upload | (none) |
| Resource description | `<parent><slug>/index.ttl` | upload | `resource-description` |
| Folder | `<parent><slug>/` | create folder | (described by its row) |
| Main catalog | the catalog the owner's profile links (Section 5.5), else `catalog.ttl` | every change | `catalog` |
| Deletion log of a catalog | `catalog-tombstones.ttl` in the catalog's container | every removal of a row | `deletion-log` |
| Trash | `trash/` | soft delete | (none) |
| Access rule of the trash | announced by the trash's `Link: <...>; rel="acl"` header, `trash/.acl` on most servers | see I6 | (WAC, not checked here) |
| Trash catalog | `trash/catalog.ttl` | soft delete, restore, purge | `catalog` |
| Deletion log of the trash catalog | `trash/catalog-tombstones.ttl` | restore, purge | `deletion-log` |
| Trash entry | `trash/<id>/` | soft delete | (none) |
| Payload of a file | `trash/<id>/payload` | soft delete | (none) |
| Copy of the resource description | `trash/<id>/index.ttl` | soft delete | `resource-description` |
| Payload of a folder | `trash/<id>/payload/`, mirroring the folder's subtree | soft delete | (none; its `index.ttl` files are `resource-description`) |
| Catalog snapshot of a folder | `trash/<id>/catalog-snapshot.ttl` | soft delete | `catalog` |
| Tombstone | `trash/<id>/tombstone.ttl` | soft delete | `tombstone` |
| Access-rule snapshot | `trash/<id>/acl-snapshot.ttl`, only if the item had its own access rule | soft delete | (inert data, I7) |

A writer MUST use these names. The slug of a container is not significant: Solid.Drive names a container after the item, percent-encoded once (versions before 2.2.1 lower-cased the name and replaced every run of other characters with `-`), and readers MUST take an item's name from its row or resource description, never from the slug. Readers find the trash at `trash/` in the storage root. Every Turtle document in this table is served as `text/turtle`.

### 5.1 Resource description (`index.ttl`)

The resource description of a file is the document `index.ttl` in the file container. Its subject is the document itself. The shape is `sdsh:ResourceDescriptionShape`.

| Term | Count | Value | Level |
|---|---|---|---|
| `rdf:type` | 1 or more | at least one of `schema:DigitalDocument`, `schema:ImageObject`, `schema:VideoObject`, `schema:AudioObject`, `schema:TextDigitalDocument`, `schema:SpreadsheetDigitalDocument` | MUST |
| `schema:uploadDate` | 1 | `xsd:dateTime` with a time zone: when the file reached the Pod | MUST |
| `schema:contentSize` | 1 | string of decimal digits: the size of the binary in bytes | MUST |
| `schema:encodingFormat` | 1 | media type [RFC6838] of the binary; `application/octet-stream` if it is not known | MUST |
| `schema:name` | 0 or 1 | the file name as the user sees it | SHOULD be present |
| `schema:contentUrl` | 0 or 1 | IRI of the binary, a direct child of the file container | SHOULD be present; if present, MUST be a direct child |
| `schema:dateModified` | 0 or 1 | `xsd:dateTime` with a time zone: the file's own modification time | SHOULD be present |
| `schema:publisher` | 0 or 1 | WebID of the uploader | SHOULD be present |
| `schema:description` | 0 or 1 | string | MAY |

The class in `rdf:type` SHOULD be the class that the file's row names with `dcterms:conformsTo`. `schema:contentSize` is a string because schema.org defines it as text. A reader that needs a modification time MUST take `schema:dateModified` and fall back to `schema:uploadDate`.

When an item is trashed, restored, or copied as part of a folder, its `index.ttl` is copied byte for byte. The copy keeps its statements, including their subject, so the subject of `trash/<id>/index.ttl` is the IRI of the original document; readers MUST NOT expect it to equal the URL of the copy.

Example (hand-written, conforms with no warning): [examples/valid/index.ttl](examples/valid/index.ttl)

```turtle
<https://pod.example/alice/notes.txt/index.ttl> a schema:TextDigitalDocument ;
  schema:name "notes.txt" ;
  schema:encodingFormat "text/plain" ;
  schema:contentSize "10" ;
  schema:contentUrl <https://pod.example/alice/notes.txt/notes.txt> ;
  schema:uploadDate "2026-11-01T12:04:00.000Z"^^xsd:dateTime ;
  schema:dateModified "2026-10-30T08:15:00.000Z"^^xsd:dateTime ;
  schema:publisher <https://pod.example/alice/profile/card#me> .
```

Note: Solid.Drive at `6a65290` writes no `rdf:type`, `schema:contentUrl`, or `schema:dateModified` here; see [examples/generated/index.ttl](examples/generated/index.ttl) and KG4 in Section 11.

### 5.2 Catalog and rows

A catalog is an RDF document whose subject is the document itself, typed `dcat:Catalog` [DCAT3] and marked as a Solid.Drive catalog (Section 5.5). Writers write it as Turtle; readers also accept JSON-LD. It lists each row with `dcat:dataset`; a `dcat:dataset` of another subject in the same document is not a row. The same rules apply to the main catalog, the trash catalog, and the catalog snapshot of a trashed folder. The shapes are `sdsh:CatalogShape`, `sdsh:CatalogRowShape`, `sdsh:FileRowShape`, `sdsh:DistributionShape`, `sdsh:FolderRowShape`, and `sdsh:FolderRowKindShape`.

A row is typed `dcat:Dataset` and exactly one of `sd:File` and `sd:Folder`.

**File row.** Its IRI is the file's `index.ttl` (in the trash catalog: `trash/<id>/index.ttl`).

| Term | Count | Value |
|---|---|---|
| `rdf:type` | | `dcat:Dataset` and `sd:File` |
| `dcterms:conformsTo` | 1 | class IRI of the file, such as `schema:ImageObject` |
| `dcterms:title` | 1 | non-empty string: the name shown to the user |
| `dcterms:description` | 0 or 1 | string |
| `dcterms:modified` | 1 | `xsd:dateTime` with a time zone |
| `dcterms:publisher` | 1 | WebID of the agent that wrote the row |
| `sd:hasParent` | 0 or 1 | the folder the file is shown in; absent in the trash catalog |
| `sd:tag` | 1 | UUID string |
| `dcat:distribution` | 1 | IRI; SHOULD be the row IRI followed by `#dist` |

**Distribution** of a file row:

| Term | Count | Value |
|---|---|---|
| `rdf:type` | | `dcat:Distribution` |
| `dcat:accessURL` | 1 | IRI of the binary (in the trash catalog: `trash/<id>/payload`) |
| `dcat:mediaType` | 1 | media type string; `application/octet-stream` if it is not known |
| `dcat:byteSize` | 1 | non-negative `xsd:integer` |

**Folder row.** Its IRI is the folder's container (in the trash catalog: `trash/<id>/`). It has no distribution.

| Term | Count | Value |
|---|---|---|
| `rdf:type` | | `dcat:Dataset` and `sd:Folder` |
| `dcterms:conformsTo` | 1 | `sd:Folder` |
| `dcterms:title` | 1 | non-empty string |
| `dcterms:modified` | 1 | `xsd:dateTime` with a time zone |
| `dcterms:publisher` | 1 | WebID |
| `sd:hasParent` | 0 or 1 | the parent folder; absent in the trash catalog |
| `sd:tag` | 1 | UUID string |

**Storage-root row.** The main catalog lists the storage root as a folder row with neither `sd:hasParent` nor `sd:tag` (and in Solid.Drive without title or modification time). It ends every walk up the `sd:hasParent` chain. It is the only row that MAY omit the tag. SHACL Core cannot compare a row with the storage root, so the shapes accept any untagged folder row without a parent as the storage-root row, except one that is a trash entry.

Example (generated by Solid.Drive, abbreviated from [examples/generated/catalog.ttl](examples/generated/catalog.ttl)):

```turtle
<https://pod.example/alice/catalog.ttl> a dcat:Catalog ;
  dcterms:conformsTo <https://purl.org/solid-drive/spec> ;
  dcat:dataset <https://pod.example/alice/>, <https://pod.example/alice/Projects/>,
    <https://pod.example/alice/Bericht%20%E2%80%9Efinal%E2%80%9C%20f%C3%BCr%20Zo%C3%AB.pdf/index.ttl> .
<https://pod.example/alice/> a dcat:Dataset, sd:Folder ;
  dcterms:conformsTo sd:Folder ;
  dcterms:publisher <https://pod.example/alice/profile/card#me> .
<https://pod.example/alice/Projects/> a dcat:Dataset, sd:Folder ;
  dcterms:conformsTo sd:Folder ;
  dcterms:publisher <https://pod.example/alice/profile/card#me> ;
  dcterms:title "Projects" ;
  dcterms:modified "2026-11-01T12:01:00.000Z"^^xsd:dateTime ;
  sd:hasParent <https://pod.example/alice/> ;
  sd:tag "00000000-0000-4000-8000-000000000001" .
<https://pod.example/alice/Bericht%20%E2%80%9Efinal%E2%80%9C%20f%C3%BCr%20Zo%C3%AB.pdf/index.ttl> a dcat:Dataset, sd:File ;
  dcterms:conformsTo schema:TextDigitalDocument ;
  dcterms:publisher <https://pod.example/alice/profile/card#me> ;
  dcterms:title "Bericht „final“ für Zoë.pdf" ;
  dcterms:modified "2026-11-01T12:03:00.000Z"^^xsd:dateTime ;
  sd:hasParent <https://pod.example/alice/> ;
  sd:tag "00000000-0000-4000-8000-000000000003" ;
  dcat:distribution <https://pod.example/alice/Bericht%20%E2%80%9Efinal%E2%80%9C%20f%C3%BCr%20Zo%C3%AB.pdf/index.ttl#dist> .
<https://pod.example/alice/Bericht%20%E2%80%9Efinal%E2%80%9C%20f%C3%BCr%20Zo%C3%AB.pdf/index.ttl#dist> a dcat:Distribution ;
  dcat:accessURL <https://pod.example/alice/Bericht%20%E2%80%9Efinal%E2%80%9C%20f%C3%BCr%20Zo%C3%AB.pdf/Bericht%20%E2%80%9Efinal%E2%80%9C%20f%C3%BCr%20Zo%C3%AB.pdf> ;
  dcat:mediaType "application/pdf" ;
  dcat:byteSize 15 .
```

Notes:

- Two value forms differ from DCAT 3, which gives `dcat:mediaType` the range `dcterms:MediaType` (an IRI, typically an IANA media-type IRI) and recommends `xsd:nonNegativeInteger` for `dcat:byteSize`. Both clients write and read a media-type string and an `xsd:integer`, so this version specifies those forms. Changing them would break both readers (Section 12, Q5).
- The tags in a catalog snapshot carry no meaning: a restore gives every replayed row a fresh tag (I5).
- Rows that earlier versions of Solid.Drive wrote may lack `sd:File` or `sd:Folder`, mark a folder with `dcterms:conformsTo ldp:Container`, or lack a tag. Such rows do not conform; readers accept them (R4).

### 5.3 Trash entry and tombstone

A trash entry is the container `trash/<id>/`, with a fresh UUID as `<id>`. Its parts depend on its kind:

| Kind | Payload | Description of the content | Always | If the item had its own access rule |
|---|---|---|---|---|
| file | `payload`, a copy of the binary | `index.ttl`, a copy of the resource description | `tombstone.ttl` | `acl-snapshot.ttl` |
| folder | `payload/`, a copy of the folder's subtree with the same relative paths | `catalog-snapshot.ttl`, a catalog (Section 5.2) of the rows of the folder and everything in it, as they were | `tombstone.ttl` | `acl-snapshot.ttl` |

The entry is listed in the trash catalog by a row: a file row with the IRI `trash/<id>/index.ttl` whose distribution points to `trash/<id>/payload`, or a folder row with the IRI `trash/<id>/`. A trash row has no `sd:hasParent`, a fresh tag, and the WebID of the user who trashed the item as `dcterms:publisher`. Its other values are those of the item's row in its original catalog, where a missing title becomes the last path segment, a missing modification time the deletion time, a missing class `schema:DigitalDocument`, and a missing media type `application/octet-stream`.

The access-rule snapshot is a byte copy of the access-control document of the item's container, which for a file is its file container. It is stored as an ordinary resource and grants nothing where it lies (I7).

**Tombstone.** Its subject is the document `trash/<id>/tombstone.ttl` itself. The shapes are `sdsh:TombstoneShape`, `sdsh:TombstoneNamespaceShape`, and `sdsh:TombstonePartsShape`.

| Term | Count | Value |
|---|---|---|
| `rdf:type` | | `as:Tombstone` and `prov:Entity` |
| `as:deleted` | 1 | `xsd:dateTime` with a time zone: when the item was trashed |
| `prov:invalidatedAtTime` | 1 | the same instant as `as:deleted` (writers write the same literal; readers compare instants) |
| `as:formerType` | 1 | the class of the item: the `dcterms:conformsTo` of its row for a file, `sd:Folder` for a folder |
| `dcterms:title` | 1 | for a file, the decoded name of its binary, under which a restore writes it back; for a folder, the decoded last segment of its container's path |
| `dcterms:source` | 1 | the container the item lived in before (its file container, or the folder itself) |
| `dcterms:valid` | 1 | `xsd:dateTime` with a time zone, not before `as:deleted`: the end of the retention period |
| `dcterms:hasPart` | 2 or 3 | the parts of the entry: `payload` and `index.ttl` for a file, `payload/` and `catalog-snapshot.ttl` for a folder, plus `acl-snapshot.ttl` if it exists |
| `trash:kind` | 1 | `"file"` or `"folder"` |
| `trash:originalParent` | 0 or 1 | the `sd:hasParent` of the item's row, or the folder's parent container if the folder had no row; absent if there was none |
| `trash:originalCatalog` | 1 | the catalog that held the item's row; a restore does not write there, but into the main catalog (I14) |
| `trash:originalInstance` | 1 | the IRI of that row: `<source>index.ttl` for a file, equal to `dcterms:source` for a folder |

Example (generated by Solid.Drive at `6a65290`, [examples/generated/tombstone-file-with-acl-snapshot.ttl](examples/generated/tombstone-file-with-acl-snapshot.ttl); the trash terms are still in the legacy namespace, Section 9):

```turtle
<https://pod.example/alice/trash/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/tombstone.ttl> a as:Tombstone, prov:Entity ;
  as:deleted "2026-11-01T12:08:00.000Z"^^xsd:dateTime ;
  prov:invalidatedAtTime "2026-11-01T12:08:00.000Z"^^xsd:dateTime ;
  as:formerType schema:TextDigitalDocument ;
  dcterms:title "notes.txt" ;
  dcterms:source <https://pod.example/alice/notes.txt/> ;
  dcterms:valid "2026-12-01T12:08:00.000Z"^^xsd:dateTime ;
  dcterms:hasPart <https://pod.example/alice/trash/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/payload>,
    <https://pod.example/alice/trash/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/index.ttl>,
    <https://pod.example/alice/trash/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/acl-snapshot.ttl> ;
  w3idtrash:kind "file" ;
  w3idtrash:originalParent <https://pod.example/alice/> ;
  w3idtrash:originalCatalog <https://pod.example/alice/catalog.ttl> ;
  w3idtrash:originalInstance <https://pod.example/alice/notes.txt/index.ttl> .
```

The same tombstone in the namespace this specification defines is [examples/valid/tombstone-purl-namespace.ttl](examples/valid/tombstone-purl-namespace.ttl). A folder's tombstone is [examples/generated/tombstone-folder.ttl](examples/generated/tombstone-folder.ttl), and one for a name with spaces, quotation marks, and non-ASCII letters is [examples/generated/tombstone-file-unusual-name.ttl](examples/generated/tombstone-file-unusual-name.ttl).

### 5.4 Deletion log

Each catalog has a deletion log, the document `catalog-tombstones.ttl` in the catalog's container: `catalog-tombstones.ttl` for the main catalog and `trash/catalog-tombstones.ttl` for the trash catalog. A catalog snapshot has none. The shape is `sdsh:DeletionRecordShape` with `sdsh:DeletionLogEntryShape`.

Each entry is one statement: the removed row's tag as the IRI `urn:uuid:<tag>` [RFC9562], with `as:deleted` and the time of removal as `xsd:dateTime` with a time zone. A log holds one entry per removed tag and nothing else; readers MUST ignore other statements. A missing log is an empty one.

```turtle
<urn:uuid:00000000-0000-4000-8000-000000000004> as:deleted "2026-11-01T12:08:00.000Z"^^xsd:dateTime .
<urn:uuid:00000000-0000-4000-8000-000000000006> as:deleted "2026-11-01T12:09:00.000Z"^^xsd:dateTime .
```

A writer appends with an N3 Patch that only inserts [SOLID-PROTOCOL], and creates a missing log with a PUT carrying `If-None-Match: *` (I3). An entry MAY be removed once it is older than the log's retention period, by a statement-level delete of exactly the expired entries (I3); Solid.Drive defines that period as 30 days, the same as the trash.

### 5.5 Marking, finding, and reading a catalog

**Marker.** A catalog states that it is a Solid.Drive catalog with one statement about itself, `dcterms:conformsTo` with the IRI of this specification:

```turtle
<https://pod.example/alice/catalog.ttl> a dcat:Catalog ;
  dcterms:conformsTo <https://purl.org/solid-drive/spec> .
```

The IRI names the specification as a whole, not one of its versions, so that a client recognizes a catalog that a later version marked; a version that earlier clients must not read needs another marker. It is not the IRI of `sdsh:CatalogShape`, because every DCAT catalog matches that shape. The marker is a statement about the document, not a protection: whoever can write the document can write the marker, and the rows of a marked catalog are read with the same care as before. The main catalog, the trash catalog, a catalog snapshot, and a shared catalog carry it alike: the marker says that a document is a catalog in the format of this specification, not which of these catalogs it is. The shape `sdsh:Catalog-marker` reports a catalog without it as a warning, since every catalog written before version 0.10.0 lacks it.

**Catalogs without the marker.** In these rules, the catalog's IRI is the address the client reads, also when spelled with the host in another case or with an explicit default port (`https://Pod.Example:443/alice/catalog.ttl` is `https://pod.example/alice/catalog.ttl`); `http:` and `https:` are different IRIs. A document without the marker was written by an earlier version of Solid.Drive, or by Solid.Sync, if all of the following hold:

- its own IRI is a catalog: typed `dcat:Catalog`, or the subject of `dcat:dataset` (Solid.Drive 1.0 created the catalog with the PATCH of its first row, which servers such as the Community Solid Server accept for a missing document, so the type is missing there);
- the document describes no other catalog: no other subject is typed `dcat:Catalog` or has `dcat:dataset`;
- it states nothing about the catalog except the type `dcat:Catalog`, its rows, and a name, description, or modification time (`dcterms:title`, `dcterms:description`, `rdfs:label`, `dcterms:modified`), as SolidOS or a hand edit adds them.

So was an untyped document that states nothing but what Solid.Drive states about distributions (the type `dcat:Distribution`, `dcat:accessURL`, `dcat:mediaType`, `dcat:byteSize`, and `dcat:distribution`): what Solid.Drive 1.0 left after its last row was removed. A document without any statement that holds nothing but white space and `@prefix` or `@base` lines, or JSON-LD with nothing but a `@context`, is an empty catalog. Any other document without the marker is not a Solid.Drive catalog, such as another app's DCAT catalog (which usually has a subject of its own or a publisher), an address book, or notes saved under the catalog's name. A reader MUST NOT read it as the catalog (R6), and a writer MUST NOT change it (I12). The rule cannot tell an earlier Solid.Drive catalog from another app's catalog that states nothing about itself but its type, rows, and name; such a catalog is taken for Solid.Drive's.

A reader takes the rows of the catalog under every spelling of its IRI. A writer that finds statements about the catalog under another spelling moves them to the IRI it reads, by deleting and inserting them in the same write (I3).

**Finding the main catalog.** A client finds the main catalog in the owner's WebID profile document, and in no other document:

1. the objects of `<WebID> dcat:catalog`;
2. without any, the objects of `<profile document> dcat:catalog`, the statement that earlier versions of Solid.Drive wrote;
3. a link to a document outside the storage root is not used: its URL must have the storage root's origin, and its path must start with the storage root's path. Without a usable link, the main catalog is `catalog.ttl` in the storage root;
4. of several usable links, the client MUST take the one whose IRI, written in the normal form above, comes first in code-point order, so that every client takes the same one, and SHOULD tell the user that the profile links more than one catalog and which one it uses. The others are not read.

A client MAY add `<WebID> dcat:catalog <catalog>` to a profile that has neither statement, or whose only link is one on the profile document that it does not use because it points outside the storage, with a patch that only inserts. It MUST NOT add one to a profile whose WebID has a link, wherever it points, or whose profile document links the catalog in use, so that the WebID never gets a second link. A client MUST NOT pick another document when the catalog cannot be read or is not a Solid.Drive catalog (I12).

**Reading a catalog.** A reader asks for `text/turtle, application/ld+json;q=0.9, */*;q=0.1`, bypassing caches, and parses the body as JSON-LD when its `Content-Type` is `application/ld+json`, otherwise as Turtle. Servers answer in the type a document was stored in whenever the request accepts that type, so a reader that accepted only Turtle would fail on a catalog that another client stored as JSON-LD. The rows are the IRI objects of `<catalog> dcat:dataset`; a row without `dcat:distribution` has no media type, size, or address of its own. The result of a read is one of:

- `404` or `410`: there is no catalog yet, whether the client reads it to list it or to write it. A writer creates it with `If-None-Match: *` (I3) and the marker (I13).
- another error status, or no answer: the catalog is unreadable. The reader lists no rows and tells the user that the catalog could not be loaded, not that it is empty.
- only a leading part of the document parses: the catalog is damaged. The reader MAY list the rows of that part and MUST tell the user. A writer MUST NOT write to it, because a write built from that part would drop every row after it (I12). A Turtle document that breaks in its first statement, or behind a stray line before it, is damaged too, with no rows to list, when the rest of it states rows or the type of the catalog; only a document whose rest says nothing about the catalog is taken for text.
- text without any statement, such as plain text or only comments, or a document that is not a Solid.Drive catalog by the rules above: the reader lists none of its contents and tells the user (R6), naming the marker statement and saying that once the document is moved to another address, the client starts a new catalog at this one.
- otherwise the catalog was read completely.

## 6. Vocabulary

Every term except four comes from an established vocabulary. Prefixes used in this document:

| Prefix | Namespace | Vocabulary |
|---|---|---|
| `as:` | `https://www.w3.org/ns/activitystreams#` | Activity Vocabulary [AS2] |
| `dcat:` | `http://www.w3.org/ns/dcat#` | DCAT 3 [DCAT3] |
| `dcterms:` | `http://purl.org/dc/terms/` | DCMI Metadata Terms [DCTERMS] |
| `prov:` | `http://www.w3.org/ns/prov#` | PROV-O [PROV-O] |
| `schema:` | `http://schema.org/` | schema.org [SCHEMA] |
| `sd:` | `https://purl.org/solid-drive/catalog#` | Solid.Drive catalog vocabulary 1.2.0 |
| `trash:` | `https://purl.org/solid-drive/trash#` | this specification ([trash.ttl](trash.ttl)) |
| `w3idtrash:` | `https://w3id.org/trash#` | legacy IRIs of the trash terms (Section 9) |
| `sdsh:` | `https://purl.org/solid-drive/shapes#` | the shapes of this specification ([shapes.ttl](shapes.ttl)) |

Terms reused, by document:

| Document | Terms |
|---|---|
| Resource description | `schema:DigitalDocument`, `ImageObject`, `VideoObject`, `AudioObject`, `TextDigitalDocument`, `SpreadsheetDigitalDocument`, `name`, `description`, `encodingFormat`, `contentSize`, `contentUrl`, `uploadDate`, `dateModified`, `publisher` |
| Catalog and rows | `dcat:Catalog`, `dataset`, `Dataset`, `distribution`, `Distribution`, `accessURL`, `mediaType`, `byteSize`; `dcterms:conformsTo`, `title`, `description`, `modified`, `publisher`; `sd:File`, `sd:Folder`, `sd:hasParent`, `sd:tag` |
| Tombstone | `as:Tombstone`, `deleted`, `formerType`; `prov:Entity`, `invalidatedAtTime`; `dcterms:title`, `source`, `valid`, `hasPart` |
| Deletion log | `as:deleted` |

Terms defined by this specification, in [trash.ttl](trash.ttl):

| Term | Kind | Meaning |
|---|---|---|
| `trash:kind` | `owl:DatatypeProperty`, functional | whether the entry holds a file or a folder: `"file"` or `"folder"` |
| `trash:originalParent` | `owl:ObjectProperty`, functional | the folder the item was shown in before it was trashed |
| `trash:originalCatalog` | `owl:ObjectProperty`, functional | the catalog that held the item's row |
| `trash:originalInstance` | `owl:ObjectProperty`, functional | the IRI of the item's row in that catalog |

These four record where the item sat in a catalog, which no standard vocabulary describes; a restore needs them to put the row back. `trash:originalCatalog` only tells a reader where the row was: a restore writes the row into the main catalog it uses (I14). Each is declared `owl:equivalentProperty` to its legacy IRI in `https://w3id.org/trash#`. Their domain is `as:Tombstone`. `trash:originalCatalog` has the range `dcat:Catalog`; the other two object properties have no range axiom on purpose, because their values name resources as they were before the deletion, and the shapes, not inference, check their form.

## 7. Lifecycle

An item is in one of three states. A restore returns it to the first.

- **Active**: the item exists at its location (a file container with its binary and `index.ttl`, or a folder container), and a row with tag *t* lists it in its catalog.
- **Trashed**: the item no longer exists at its location; a complete trash entry (I1) holds it, the trash catalog lists the entry, and the deletion log of the original catalog lists *t*.
- **Purged**: neither the item nor a trash entry exists. Only *t* remains in the deletion log, until the log's retention period ends.

An item that has been restored is active again, at its old location or under a new name, with a fresh tag *t′*; its old tag *t* stays in the deletion log. That is what keeps a stale copy of the old row from coming back (I5).

```mermaid
stateDiagram-v2
    [*] --> Active: upload or create folder (fresh tag)
    Active --> Trashed: T1 soft delete
    Trashed --> Active: T2 restore (fresh tag)
    Trashed --> Purged: T3 purge (on request, or once retention ends)
    Purged --> [*]: deletion-log entry expires
```

| Transition | From | To | Precondition | Writes, in this order |
|---|---|---|---|---|
| T1 soft delete of a file | Active | Trashed | the trash is owner-only (I6); `trash/` does not exist yet, or holds nothing but trash entries named by a UUID, the trash catalog, its deletion log, and access-control and description resources; the item is not a container named in I14; the client can write and control the binary and write its container | 1. `trash/` and `trash/<id>/`; 2. `acl-snapshot.ttl` if the item has its own access rule (best effort); 3. `payload` (copy of the binary, keeping its validators) and `index.ttl`; 4. `tombstone.ttl`; 5. the row in the trash catalog (fresh tag): the entry is now complete; 6. a conditional `DELETE` of the binary (I2, I4); 7. the rest of the file container, unless the binary is listed again; 8. removal of the row from the original catalog, appending its tag to the deletion log (I5) |
| T1 soft delete of a folder | Active | Trashed | as above, for the folder and its parent | 1. and 2. as above; 3. `payload/` (copy of the subtree) and `catalog-snapshot.ttl` (the rows of the folder and its descendants); 4. `tombstone.ttl`; 5. the folder row in the trash catalog; 6. deletion of the subtree, each document only if it is still the copied version (I2); 7. removal of the rows of the folder and every descendant, appending each tag to the deletion log |
| T2 restore | Trashed | Active | the tombstone conforms (a tombstone without `trash:kind` as R3 reads it); the entry and every target pass I14; the target location is free, or the user chose to replace what is there or to keep both (I8), or the original location is a protected container and the restore writes next to it under a new name (I14) | 1. the container; 2. the binary (from `payload`, under the tombstone's `dcterms:title`) and `index.ttl`, or the subtree from `payload/`; 3. the access rule from `acl-snapshot.ttl` if it leaves the restoring user in control, otherwise a rule that admits only that user (I7); 4. for a file, the row in the main catalog (I14) with the values of the trash row, a fresh tag, `sd:hasParent` from `trash:originalParent`, and the restoring user as `dcterms:publisher`; for a folder, every row of the snapshot unchanged except for a fresh tag (and new IRIs when restoring under a new name); 5. deletion of the trash entry; 6. removal of its trash-catalog row, appending its tag to the trash deletion log |
| T3 purge | Trashed | Purged | the owner asked for it, or `dcterms:valid` has passed and the tombstone conforms (I10) | 1. deletion of the entry's resources and its container; 2. removal of its trash-catalog row, appending its tag to the trash deletion log |

If T1 fails before step 5 completes, the writer deletes the partial entry and the original stays (I1). If it is interrupted between steps 5 and 6, the item exists both at its location and in the trash, which is the safe direction: a client MAY purge or restore that entry later. If T2 fails before its step 4 completes, the writer deletes what it restored and the entry stays.

Not allowed:

- any transition out of Purged: a purge is final;
- a restore of an entry whose tombstone is missing or does not conform (a tombstone without `trash:kind` as R3 reads it); such an entry can only be purged on request;
- changing a trash entry in place (I11), or moving an entry within the trash;
- a soft delete into a trash that agents other than the owners can read (I6);
- a restore that replaces or removes something at the target location without the user's choice (I8);
- a restore that writes outside the owner's items, or into another catalog than the main catalog (I14).

A hard delete, the plain `DELETE` of the Solid Protocol, bypasses this model. Solid.Drive offers it only when a soft delete is impossible, and it still removes the row and appends the tag to the deletion log.

## 8. Invariants

Every writer MUST keep I1 to I14; every reader MUST keep R1 to R6. The writer rules W1 to W4 of the companion paper on Solid.Drive and Solid.Sync correspond to I1 with I2 (W1), I3 with I4 (W2), I5 (W3), and I6 (W4).

**I1. Complete before remove.** A writer MUST NOT remove any part of an item (its binary, `index.ttl`, container, or row) before its trash entry is complete: the payload, the copy of `index.ttl` (file) or `catalog-snapshot.ttl` (folder), the tombstone, the row in the trash catalog, and the access-rule snapshot if the item had its own access rule and the snapshot was taken. If any of these writes fails, the writer MUST delete the partial entry and leave the item as it was. An interruption then leaves an item in two places, never in none.

**I2. Remove only the copied version.** The removal of a file's binary MUST be conditional on the version that was copied into the payload. The writer reads the binary for the copy with a request that bypasses caches, and sends the `DELETE` with `If-Match` and that strong entity tag. If the server sent only a weak tag or none, the writer MUST compare the binary's current validators with the copied ones by `HEAD` (the entity tag by weak comparison, `Last-Modified`, and `Content-Length`) right before the `DELETE`, MUST NOT delete if any differs, and SHOULD send `If-Unmodified-Since` with the copied `Last-Modified`. After the binary is gone, the writer MUST NOT delete the rest of the file container if the binary is listed in it again. The same applies to every resource of a trashed folder.

**I3. Change only your own statements in shared documents.** A writer MUST change a catalog, the trash catalog, or a deletion log either with an N3 Patch that names exactly the statements it adds and removes [SOLID-PROTOCOL], or with a whole-document `PUT` that carries `If-Match` with the strong entity tag of the representation it changed, or `If-None-Match: *` when it creates the document. A writer SHOULD use N3 Patch whenever the server offers it (`Accept-Patch: text/n3`), with or without an entity tag. For a `PUT` after a read that brought only a weak entity tag or only `Last-Modified`, the writer MUST compare the document's current validators with those it read by `HEAD` right before the `PUT` (the entity tag by weak comparison, `Last-Modified`, and `Content-Length`), MUST NOT write if any differs but read again (I4), and MUST send `If-Unmodified-Since`. A writer MUST NOT write a shared document for which the server offers neither N3 Patch nor a validator, and MUST NOT write statements back that it did not mean to change. When a patch adds statements to an existing row and removes none, the writer SHOULD also delete and re-insert one unchanged statement of that row, so that the patch fails if another client removed the row meanwhile, instead of leaving orphaned statements. An N3 Patch cannot name a blank node [SOLID-PROTOCOL]. A writer that removes statements with blank nodes, such as the distribution of a row that another client wrote as a blank node, leaves them in the document and removes the others by N3 Patch, rather than replacing the whole document: once the row is removed, they describe nothing that the catalog lists. Only a change that adds a statement with a blank node needs the whole-document `PUT`. The `HEAD` of the re-check carries the same `Accept` header as the read, so that a server that negotiates the representation describes the one that was read.

**I4. Act on a failed precondition.** When a write of I3 fails with `412 Precondition Failed`, or a patch fails with `409 Conflict` (a statement to delete is gone) or `404 Not Found` or `410 Gone` (the document is gone), the writer MUST read the document again, apply its own change to the new state, and retry. It MUST stop after a bounded number of attempts (Solid.Drive: 8, with exponential back-off of at most 1 s) and report the failure without writing; it MUST NOT fall back to an unconditional write. When the `DELETE` of I2 fails with `412`, the writer MUST check the binary with `HEAD`: if it is gone (`404` or `410`), another client deleted it, the trash entry holds the only copy, and the writer MUST keep the entry and finish the soft delete; otherwise another client changed it, and the writer MUST keep it, remove the trash row and then the trash entry, and tell the user. When the `DELETE` fails with another `4xx`, the writer MUST likewise keep the binary and undo the trash entry. When the effect of the `DELETE` is unknown (a `5xx` or a network error), the writer MUST keep the trash entry, because a duplicate is safe and a lost file is not.

**I5. A replayed addition loses.** Every addition of a row, including a restore and the replay of a catalog snapshot, MUST receive a fresh tag. A writer MUST NOT add a row with a tag that the catalog's deletion log lists; a writer that adds a row under a tag it did not just mint MUST read the log within the conditional update of I3 that writes the row, so that a retry after a failed precondition reads it again. A writer that removes a tagged row MUST append its tag and the time of removal to the deletion log of the same catalog before it reports success, and SHOULD append it only once the removal from the catalog succeeded: a reader treats a logged tag as removed (R5), so a tag logged before a removal that then fails names a row the catalog still lists. A row whose tag is not a UUID is removed without a log entry, since the log names tags as `urn:uuid:` IRIs (R4).

**I6. Only owners read the trash.** The access rule that applies to `trash/` MUST grant access only to the Pod's owners: no `acl:agentClass`, `acl:agentGroup`, or `acl:origin` without an agent, and no other `acl:agent`, with `acl:default` so that every entry inherits it. A writer MUST NOT move anything into a trash whose rule grants anyone else read or control access; if it cannot establish the rule, it MUST NOT trash and MUST NOT delete. On a server that uses ACP instead of WAC, a writer MUST NOT trash. Solid.Drive does not check this yet (KG6).

**I7. The access-rule snapshot is inert.** `acl-snapshot.ttl` MUST be an unchanged byte copy of the item's own access-control document, stored as an ordinary resource. A restore MUST write it back to the access-control resource of the restored container, as the restored container's `Link: <...>; rel="acl"` header announces it, only if it leaves the restoring user in control: an `acl:Authorization` that names the restored container with `acl:accessTo` and grants `acl:Control` to that user by `acl:agent`, to `acl:AuthenticatedAgent`, or to `foaf:Agent`. It writes the snapshot back unchanged when the container is restored at its old location, and with every IRI of the old container replaced by the new one when it is restored under a new name (I8). Otherwise the restore MUST write instead a rule that grants access only to the restoring user, with `acl:default` so that everything in the container falls under it, and SHOULD tell the user that the item's sharing was not restored: a restored item may be shared with fewer agents than before, never with more, and its owner never loses control of it. If the snapshot cannot be read or is not valid RDF, the restore MUST fail and keep the entry, so that the entry keeps the snapshot (I9). The check does not reveal a snapshot that someone changed in the trash; I6 prevents that. Readers MUST NOT interpret the snapshot as statements about the trash entry, and MUST NOT apply it to anything else.

**I8. A restore never overwrites.** Before a restore writes anything, it MUST check that the target is free: neither `index.ttl` nor the binary exists in the target file container, or the target folder container does not exist. If the target is occupied, the restore MUST stop and report both versions, unless the user chose either to replace the occupant, which the writer first moves to the trash with T1, or to keep both, which restores under a new free name. The check and the writes are not atomic (KG9).

**I9. A failed read never leads to a deletion.** A writer MUST NOT remove, purge, or restore over anything because of a read that failed or was ambiguous: an error status, a document that is not valid RDF, or a listing it could not read. It treats the state as unknown.

**I10. Purge only what has expired, or on request.** A client MAY purge a trash entry on its own only if the entry's tombstone conforms (a tombstone without `trash:kind` as R3 reads it) and its `dcterms:valid` has passed. It MAY purge any entry when the owner asks for it. Since clients purge only when they run, the retention period is a minimum, not a deadline.

**I11. Tombstones and entries are immutable.** A writer MUST NOT change a tombstone or any other part of a trash entry. Restore and purge delete the entry as a whole.

**I12. Write only a catalog that was read completely.** A writer MUST NOT write to a catalog that is unreadable, damaged, or not a Solid.Drive catalog (Section 5.5), and MUST tell the user why. It MUST NOT write the change to another document instead, such as one under another name.

**I13. Mark the catalog.** A writer MUST write the marker of Section 5.5 into every catalog it creates. The first time it writes to a catalog without the marker that an earlier version wrote, it MUST add the marker, and the type `dcat:Catalog` if that is missing, and keep every statement of the document. It MUST NOT add the marker to any other document. Any write lets the server re-serialize the document, an N3 Patch as much as a `PUT`, so comments and the layout of the document are lost with it. A client SHOULD therefore not write to a catalog without the marker only to add the marker, without an action of the user, when the document holds comments; it adds the marker with the next write the user starts.

**I14. A restore writes only where the owner's items live.** A tombstone and a trash row are data on the Pod that any agent with write access to the trash could have written, so a restore MUST NOT write wherever they point. Before T2 writes anything, the writer MUST check that the trash entry is a container directly in `trash/` of the storage root, and MUST NOT read from or delete anything else as the entry. Every container it would create or write into MUST lie below the storage root and outside `trash/`, and MUST NOT be or hold the storage root, the owner's WebID profile document, the main catalog, `catalog.ttl` in the storage root, or a container that the client needs for itself (Solid.Drive: its app container `my-solid-app/`). It also MUST NOT be a container that the Pod uses for itself directly in the storage root, compared without regard to letter case (Solid.Drive: `inbox/`, `settings/`, `public/`, `profile/`, `trash/` itself, and their Windows short names). The binary of a file MUST lie directly in the restored file container. A restore MUST write the restored rows into the main catalog it uses (Section 5.5), whatever `trash:originalCatalog` names. If a check fails, the restore MUST stop before it writes anything, keep the entry, and tell the user. The only exception is when the original location is a protected container listed above. The restore MUST NOT write into the container. If the container is free, the restore SHOULD restore the item next to it under a new free name, as under the keep-both rule (I8), and tell the user. If it is occupied, the user can choose to keep both, but a choice to replace it is refused.

**R1.** A reader MUST accept the trash terms in both namespaces of Section 9, and treat them as the same terms.

**R2.** A reader MUST ignore statements and terms it does not know, so that later minor versions can add them.

**R3.** A reader MUST treat a tombstone without `trash:kind` as `"file"`, because tombstones written before folders could be trashed have none. It checks such a tombstone as if it stated `trash:kind "file"`, in the namespace of its other trash terms (Section 9), and applies T2 and I10 to that result, so that the entry can be restored and expire. A writer still MUST write `trash:kind`.

**R4.** A reader MUST accept rows of earlier versions: a folder marked only with `dcterms:conformsTo ldp:Container`, and a row without a tag or with a tag that is not a UUID, which it treats as a row that the deletion log cannot suppress.

**R5.** A reader MUST NOT conclude that an item is deleted from a failed read (I9), and MUST treat a tag listed in the deletion log as removed, whatever its time.

**R6.** A reader MUST read a document as a catalog only when it carries the marker or an earlier version wrote it (Section 5.5). It MUST NOT list anything else at a catalog's address as rows, and SHOULD tell the user that the document is not a Solid.Drive catalog, which statement marks one, and that moving the document to another address lets the client start a new catalog.

## 9. Namespace migration

Both clients write the four trash terms with the IRIs `https://w3id.org/trash#kind`, `#originalParent`, `#originalCatalog`, and `#originalInstance` today (Solid.Drive at `6a65290`, Solid.Sync at `fb4a118`), and every existing Pod holds tombstones with these IRIs. That namespace does not resolve (`https://w3id.org/trash` answered 404 on 2026-11-18), and nobody has registered the name `trash` at w3id.org (checked on 2026-11-18), so anyone could register it and give it another meaning. This specification therefore defines the terms in `https://purl.org/solid-drive/trash#`, next to the catalog vocabulary at `https://purl.org/solid-drive/catalog#`, and the migration follows these rules:

- **M1.** Readers MUST accept both namespaces with the same meaning (R1). The vocabulary states this with `owl:equivalentProperty`, and the shapes accept either with `sh:alternativePath`.
- **M2.** A tombstone MUST use one namespace for all four terms, never both and never a mix (`sdsh:TombstoneNamespaceShape`).
- **M3.** Writers MUST keep writing `https://w3id.org/trash#` until released versions of both Solid.Drive and Solid.Sync read both namespaces. Until then a tombstone in the new namespace would be unreadable for the other client, so it could not be restored there. Solid.Drive at `6a65290` already reads both.
- **M4.** After that point, writers SHOULD switch to `https://purl.org/solid-drive/trash#`. Both steps are tracked for Solid.Drive in [#191](https://github.com/WSE-research/Solid.Drive/issues/191) and for Solid.Sync in its issue #32.
- **M5.** Existing tombstones are not rewritten (I11). They disappear with their entries, so readers MUST accept the legacy namespace for as long as entries written before the switch can exist; this version sets no end, and a later major version may.

## 10. Checking a document

A document is checked in a role, which its place in the layout gives (Section 5.0). Validating it against the shapes graph alone would let a document that lacks its main statements pass, because no shape would target it. So for each role a checker adds one `sh:targetNode` to the shapes graph before validating:

| Role | Documents | Focus node added | Shapes that apply |
|---|---|---|---|
| `resource-description` | `index.ttl` | the document, or for a copy in the trash its single subject | `sdsh:ResourceDescriptionShape` |
| `catalog` | `catalog.ttl`, `trash/catalog.ttl`, `catalog-snapshot.ttl` | the document, for `sdsh:CatalogShape` | also every row and distribution, through the shapes' own targets |
| `tombstone` | `trash/<id>/tombstone.ttl` | the document, for `sdsh:TombstoneShape`, `sdsh:TombstoneNamespaceShape`, and `sdsh:TombstonePartsShape` | |
| `deletion-log` | `catalog-tombstones.ttl` | none: the shapes target every subject with `as:deleted`, and an empty log conforms | `sdsh:DeletionRecordShape` |

The shapes use SHACL Core only [SHACL]. Four rules compare values with each other in ways SHACL Core cannot express, so a checker tests them in code:

- `spec:contentUrlInContainer`: `schema:contentUrl` names a direct child of the container that holds the `index.ttl`.
- `spec:partInEntry`: every `dcterms:hasPart` of a tombstone lies in the tombstone's own trash entry.
- `spec:fileInstanceIsIndex`: for a file, `trash:originalInstance` is `<dcterms:source>index.ttl`.
- `spec:deletionTimesEqual`: `prov:invalidatedAtTime` is the same instant as `as:deleted`. (`sh:equals` would compare the literals, so the same instant in two lexical forms would fail.)

A deletion log that holds statements other than `as:deleted` gets the warning `spec:logHoldsDeletionsOnly`.

The reference checker is [tests/integration/soft-delete-spec/specValidation.ts](../../tests/integration/soft-delete-spec/specValidation.ts), which uses `rdf-validate-shacl`. The test [softDeleteSpec.test.ts](../../tests/integration/soft-delete-spec/softDeleteSpec.test.ts) runs in the repository's Vitest suite and therefore in CI. It checks the Solid.Sync golden fixtures, the documents that Solid.Drive's own code writes, and the examples, and it keeps the version numbers of this text, the vocabulary, and the shapes equal. `SPEC_REPORT=1 npx vitest run tests/integration/soft-delete-spec` prints the counts below.

**Documents generated from Solid.Drive's code.** [generateDocuments.ts](../../tests/integration/soft-delete-spec/generateDocuments.ts) runs Solid.Drive's own code on an in-memory Pod: the upload and create-folder hooks through the real LDO library, the catalog functions, and the soft-delete, restore, and purge services. It creates two folders, uploads five files (one with spaces, quotation marks, and non-ASCII letters in its name, one of a type the browser does not recognize), trashes two files and a folder, restores one file and the folder, and purges the other file. It runs once on a Pod with N3 Patch, like the Community Solid Server, and once without, like the PHP Solid Server, where the clients take their conditional-`PUT` paths. Every distinct state of every Turtle document after each step counts once; access-control documents and the profile are not counted.

**Results for version 0.12.0, Solid.Drive main at `6a65290`:**

| Source | Documents | Conform | Catalog | Resource description | Tombstone | Deletion log |
|---|---|---|---|---|---|---|
| Solid.Sync golden fixtures (Solid.Drive v2.1.0) | 8 | 7 | 3 of 3 | 0 of 1 | 2 of 2 | 2 of 2 |
| Solid.Drive, Pod with N3 Patch | 38 | 23 | 14 of 20 | 0 of 9 | 3 of 3 | 6 of 6 |
| Solid.Drive, Pod without N3 Patch | 38 | 23 | 14 of 20 | 0 of 9 | 3 of 3 | 6 of 6 |

Both Pods yield the same 38 graphs. Every violation has one of three causes:

- The only failing golden document is `trash/<id>/index.ttl` in `solid_drive_v2.1.0_soft_delete.json`. It lacks `schema:uploadDate`, `schema:contentSize`, and `schema:encodingFormat`: Solid.Sync's test harness seeded the original `index.ttl` with nothing but an `rdf:type`, and Solid.Drive's soft delete copied it unchanged. Neither the shape nor the code is wrong; the fixture holds a stub.
- All 9 resource descriptions written by Solid.Drive lack `rdf:type` (`sdsh:ResourceDescription-type`, `sdsh:ResourceDescription-typeKnown`). The code is wrong: Solid.Drive's own ShEx shape `src/.shapes/catalogEntry.shex` requires the type, and Solid.Sync's reader ignores an `index.ttl` without a type it knows. See KG4. The same 9 documents also get the warnings for missing `schema:dateModified` and `schema:contentUrl`.
- The file uploaded without a media type gives one `index.ttl` without `schema:encodingFormat` and a row with `dcat:mediaType ""`, which fails each of the 6 states of the main catalog from that upload on (`sdsh:Distribution-mediaType`). The code is wrong: its own soft delete writes `application/octet-stream` for the same case. See KG5.

All tombstones, deletion logs, trash catalogs, and catalog snapshots conform, as do all main-catalog states before the upload without a media type. Solid.Drive writes the marker of Section 5.5 into every catalog, so none of its 20 catalog states gets the warning `sdsh:Catalog-marker`; each of the 3 catalogs among the golden fixtures gets it, because Solid.Drive v2.1.0 wrote no marker. The test fails if Solid.Drive's output shows a violation that is not one of these, or one of these in a document other than those named here, if one of them disappears, or if the counts differ from the table above, so that this section is updated whenever the output changes.

**Examples.** [examples/](examples/) holds the documents used above: `generated/` (Solid.Drive's output, which the test keeps equal to what the code writes), `valid/` (4 hand-written documents that conform without warnings), `invalid/` (19 hand-written documents, each failing with exactly the findings its header names), and `solid-sync-v2.1.0/` (the golden fixtures). See [examples/README.adoc](examples/README.adoc).

## 11. Known gaps

Where the implementations do not meet this specification yet, as of Solid.Drive `6a65290` and Solid.Sync `fb4a118`. A gap that Solid.Drive has fixed keeps its number, so that earlier references stay valid. This section is informative.

- **KG1, Solid.Drive [#189](https://github.com/WSE-research/Solid.Drive/issues/189), fixed:** before the fix, the soft delete of a folder deleted the original subtree without preconditions, and both restore paths wrote with unconditional `PUT`s. Solid.Drive now deletes each document of a trashed folder only if it is still the copied version (I2), and a restore creates every resource with `If-None-Match: *` and removes on failure only what still holds the bytes it wrote. The purge and the cleanup of a trash entry after a restore are still unconditional, but touch only resources inside the trash entry.
- **KG2, Solid.Drive [#170](https://github.com/WSE-research/Solid.Drive/issues/170):** a purge removes the tombstone, and the deletion log keeps only the tag and the time, not where the item was. A device without a sync baseline that still holds a copy cannot tell it from a new file and uploads it again; Solid.Sync's live scenario S7c observed this in 5 of 5 runs. A fix needs a deletion record that outlives the trash entry, such as `dcterms:source` on the log entry, and a log retention longer than the trash retention.
- **KG3, Solid.Drive [#169](https://github.com/WSE-research/Solid.Drive/issues/169), fixed:** before the fix, a restore put the decoded file name into URLs and IRIs, so names with spaces, quotes, `#`, `?`, `+`, `;`, `&`, `:`, or `%` made it fail or left the catalog invalid. Solid.Drive now percent-encodes a name once wherever it becomes part of a URL. The generated documents of Section 10 purge the file with the unusual name only so that they include a purge.
- **KG4, no issue yet:** Solid.Drive's upload (`useFileUpload`, through LDO) writes `index.ttl` with `schema:name`, `encodingFormat`, `contentSize`, `uploadDate`, and `publisher`, but without `rdf:type`, `schema:contentUrl`, and `schema:dateModified`. The missing type violates Section 5.1 and Solid.Drive's own ShEx shape, and Solid.Sync falls back to reading the binary for every file that Solid.Drive uploaded.
- **KG5, no issue yet:** for a file whose type the browser does not recognize, Solid.Drive's upload writes `dcat:mediaType ""` in the catalog and no `schema:encodingFormat`, instead of `application/octet-stream`.
- **KG6, no issue yet:** Solid.Drive neither writes an access rule for `trash/` nor checks the rule it inherits, so on a Pod whose storage root grants public read by default, trashed files are public (I6). Solid.Sync enforces the owner-only rule since its issue #14 (review item 14-1) and refuses to trash on ACP servers.
- **KG7, Solid.Sync:** Solid.Sync types `index.ttl` with `https://w3id.org/solid-drive#ImageFile`, `VideoFile`, `AudioFile`, `TextDocument`, or `SpreadsheetDocument`, IRIs that no vocabulary defines, and uses `schema:DigitalDocument` only for other files. The shapes accept only the schema.org classes of Section 5.1, which Solid.Drive's ShEx shape lists; Solid.Sync's reader accepts its own set only. Readers SHOULD accept both sets until the writers agree.
- **KG8, both clients:** no client prunes a deletion log. Solid.Drive defines a statement-level purge of expired entries (`purgeExpiredTombstones`) but no code path calls it, and Solid.Sync's deletion-log module has none, so logs only grow.
- **KG9, inherent:** the Solid Protocol has no atomic move. An interruption after the entry is complete leaves the item in two places (I1); an interruption while the entry is written leaves a partial entry without a trash row, which no client lists. A server that sends only weak entity tags leaves a window of up to one second for a write between the re-check and the `DELETE` (I2), and, without N3 Patch, between the re-check and the `PUT` of a shared document (I3).
- **KG10, scope:** Pods that use ACP are not covered. The access-rule snapshot covers only the access-control document of the item's container: Solid.Drive deletes an access-control document of the binary itself without a copy, and rules inherited from parent containers are not recorded. For a folder, Solid.Drive at `6a65290` also keeps the access rules of the resources inside it, in `trash/<id>/acl-snapshots/`, a tree that mirrors the folder, and writes them back on restore under the rule of I7. This version does not specify that container, and the tombstone does not list it as a part.
- **KG11, both clients:** the marker of Section 5.5 is newer than the Solid.Sync commit described here, so Solid.Sync neither writes nor checks it. A catalog that a client without the marker creates passes the rule for earlier versions as long as it states nothing about the catalog but its type, rows, and name, so both clients keep working on it. Solid.Drive at `6a65290` writes and checks the marker, with its fixes for [#234](https://github.com/WSE-research/Solid.Drive/issues/234) and [#235](https://github.com/WSE-research/Solid.Drive/issues/235). It still reads JSON-LD leniently: a value it cannot interpret is dropped without the catalog counting as damaged, and a later whole-document `PUT` writes the catalog back as Turtle without it; the window of one second of KG9 remains on a server without N3 Patch and with weak validators; and of several `dcat:catalog` links it takes the first that its RDF library returns, not the one of step 4 in Section 5.5. Solid.Sync (checked at `3e29bb8`) appends a removed row's tag to the deletion log before it removes the row, which I5 recommends against, and takes the first `dcat:catalog` statement of any subject in the profile document, without the check against the storage of Section 5.5.

## 12. Open questions

Decisions this version leaves to the maintainers. This section is informative.

- **Q1. The former location: `dcterms:source`, `as:origin`, or `prov:atLocation`?** A review of the companion paper suggested replacing `dcterms:source`. `dcterms:source` means "a related resource from which the described resource is derived", which fits a tombstone only loosely. `as:origin` means the indirect object an activity is directed from, so its domain is `as:Activity`, while a tombstone is an `as:Object`. `prov:atLocation` has `prov:Entity` in its domain, which the tombstone is, and reads as "the entity was at this location". Any change breaks both readers and needs the same two-step migration as Section 9.
- **Q2. A content digest in the tombstone?** A digest of the payload would let a restore verify the content and let a sync client match a local file to a trashed one without downloading it. Options: a literal in the form of the `Repr-Digest` field [RFC9530] (`sha-256=:...:`), or SPDX's `spdx:checksum` with algorithm and value. A digest costs a full read of the binary at deletion time, since Solid servers do not compute one, and a folder would need one per file in its catalog snapshot.
- **Q3. Editors and citation metadata.** Who are the editors and in which order, and should the repository carry a `CITATION.cff` or `.zenodo.json`, so that the Zenodo record of a release names them?
- **Q4. PURL targets.** `https://purl.org/solid-drive/trash` (needed), `https://purl.org/solid-drive/shapes` (recommended), and `https://purl.org/solid-drive/spec` (recommended; clients compare it and never dereference it) need redirects. Should they point to the files in this folder on GitHub, or should the app serve them next to the catalog vocabulary in `public/vocab/`? On 2026-11-18, `https://purl.org/solid-drive/catalog` redirected to `https://wse-research.org/solid.drive/vocab/solid-drive-catalog.ttl`, which answered 404.
- **Q5. DCAT value forms.** Should 1.0.0 switch `dcat:mediaType` to IANA media-type IRIs and `dcat:byteSize` to `xsd:nonNegativeInteger`, as DCAT 3 recommends (Section 5.2), at the price of another migration?
- **Q6. Strictness of `index.ttl`.** This version makes `rdf:type` a MUST, because Solid.Drive's ShEx shape, Solid.Sync's reader, and Solid.Sync's contract all require it, and marks Solid.Drive's output as non-conforming (KG4). The alternative is a SHOULD with Solid.Sync's reader relaxed.
- **Q7. The title of a trashed folder.** The tombstone of a folder carries the decoded last path segment, while its rows carry the title the user typed. Since Solid.Drive names a folder's container after its title, the two differ only for folders that earlier versions created (`"projects"` and `"Projects"`). Should the tombstone carry the title?
- **Q8. Retention of the deletion log.** #170 asks for a log retention longer than the trash retention. Which period, and should this specification fix it?
- **Q9. A versioned marker.** The marker names the specification without a version (Section 5.5). A version IRI would tell which rules a catalog follows, but a client would then not recognize a catalog that a later version marked unless it compared IRIs by prefix, which RDF does not intend. Should a writer add `dcterms:conformsTo <https://purl.org/solid-drive/spec/<version>>` next to the marker, as information only?

## 13. Change log

### 0.12.0 (2027-01-02)

- I14: A restore never writes into a container that the Pod uses at its storage root, such as `inbox/`, `settings/`, `public/` or `trash/` itself, regardless of letter case. If the original location is one of these protected containers and it is free, the restore no longer stops: it SHOULD place the item next to it under a new name, as when keeping both, and inform the user. T2 allows this.
- T1: A soft delete never moves anything into a `trash/` container that contains anything other than UUID-named trash entries, the trash catalog, its deletion log, or access-control and description resources. Such a container is treated as the user's own folder, not as the Pod's Recycle Bin. A soft delete also never moves a container protected by I14.
- Describes Solid.Drive at `6a65290`, which follows both rules; the results of Section 10 are unchanged.

### 0.11.0 (2026-12-30)

- New rule I14: a restore checks the trash entry and every target before it writes, writes only below the storage root, outside `trash/`, and not into the storage root, the profile, the catalog, or the client's own container, and writes the restored rows into the main catalog it uses, whatever `trash:originalCatalog` names. T2, Section 5.3, and Section 6 refer to it.
- I7: a restore writes the access-rule snapshot back only if it leaves the restoring user in control, moved to the new container when restoring under a new name; otherwise it writes a rule that admits only that user.
- R3: a tombstone without `trash:kind` is checked as if it stated `"file"`, so that T2 and I10 apply to it; before, such a tombstone could neither be restored nor expire.
- Section 5.5: of several usable `dcat:catalog` links, a client takes the first in code-point order and tells the user.
- Shape `sdsh:Tombstone-invalidatedAtTime` requires a time zone, and the code check `spec:deletionTimesEqual` no longer takes a time without one as local time, so its result no longer depends on the machine. Example `invalid/tombstone-invalidated-without-time-zone.ttl`.
- Describes Solid.Drive at `66ab96e`: containers keep the item's name, percent-encoded once (Section 5.0); every catalog carries the marker (Section 10); KG1 and KG3 are fixed; KG10 notes the access rules of resources inside a trashed folder; KG11 is updated. The generated examples are regenerated, and their unusual file name uses typographic quotation marks, since Solid.Drive no longer accepts `"` in a new name.

### 0.10.0 (2026-12-15)

- Section 5.5: a catalog names this specification with `dcterms:conformsTo <https://purl.org/solid-drive/spec>`, whichever catalog it is (main, trash, snapshot, shared); the rule for catalogs that earlier versions wrote without it, which accepts a name, description, or modification time of the catalog, an untyped document with nothing but distribution statements, and the catalog's IRI with another host case or an explicit default port; how the main catalog is found from the profile, including the link earlier versions stated about the profile document, and when a client may add the link on the WebID; how a catalog is read (Turtle or JSON-LD, unreadable, damaged also when broken from its first statement, not a Solid.Drive catalog, and what the user is told then).
- New rules I12 (write only a catalog that was read completely), I13 (mark the catalog, but not by a write of its own into a document with comments), and R6 (read only Solid.Drive catalogs). I3 now recommends N3 Patch whenever the server offers it, also for a change that removes statements with blank nodes, which stay; requires a `HEAD` re-check with the read's `Accept` before a `PUT` on weak validators; and forbids a write when the server offers neither N3 Patch nor a validator. I4 treats `410` like `404`. I5 recommends logging a removed tag only after the removal, and R4 treats a tag that is not a UUID like a missing one. I9 says RDF instead of Turtle.
- Shape `sdsh:Catalog-marker`, a warning. Example `valid/catalog-marked.ttl`.
- KG9 changed, KG11 added; Q4 lists the new PURL, Q9 added.

### 0.9.0 (2026-11-18)

First version. Describes the documents as Solid.Drive at `c8c4e7c` and Solid.Sync at `fb4a118` write them, defines the trash vocabulary in `https://purl.org/solid-drive/trash#` with the migration rules of Section 9, the SHACL shapes, the lifecycle, and the invariants.

## 14. References

- [AS2] Activity Vocabulary. W3C Recommendation, 23 May 2017. <https://www.w3.org/TR/activitystreams-vocabulary/>
- [DCAT3] Data Catalog Vocabulary (DCAT), Version 3. W3C Recommendation, 22 August 2024. <https://www.w3.org/TR/vocab-dcat-3/>
- [DCTERMS] DCMI Metadata Terms. Dublin Core Metadata Initiative. <https://www.dublincore.org/specifications/dublin-core/dcmi-terms/>
- [HAJIAN] P. Hajian. Thesis on the soft-deletion design of Solid.Drive, 2026. Title and bibliographic details to be completed.
- [PROV-O] PROV-O: The PROV Ontology. W3C Recommendation, 30 April 2013. <https://www.w3.org/TR/prov-o/>
- [RFC2119] S. Bradner. Key words for use in RFCs to Indicate Requirement Levels. BCP 14, RFC 2119, March 1997.
- [RFC6838] N. Freed, J. Klensin, T. Hansen. Media Type Specifications and Registration Procedures. BCP 13, RFC 6838, January 2013.
- [RFC8174] B. Leiba. Ambiguity of Uppercase vs Lowercase in RFC 2119 Key Words. BCP 14, RFC 8174, May 2017.
- [RFC9110] R. Fielding, M. Nottingham, J. Reschke. HTTP Semantics. STD 97, RFC 9110, June 2022.
- [RFC9530] R. Polli, L. Pardue. Digest Fields. RFC 9530, February 2024.
- [RFC9562] K. Davis, B. Peabody, P. Leach. Universally Unique IDentifiers (UUIDs). RFC 9562, May 2024.
- [SCHEMA] schema.org. <https://schema.org/>
- [SEMVER] Semantic Versioning 2.0.0. <https://semver.org/spec/v2.0.0.html>
- [SHACL] Shapes Constraint Language (SHACL). W3C Recommendation, 20 July 2017. <https://www.w3.org/TR/shacl/>
- [SOLID-PROTOCOL] Solid Protocol, version 0.11.0. W3C Solid Community Group. <https://solidproject.org/TR/protocol>
- [SYNC-CONTRACT] `SOLID_DRIVE_CONTRACT.md` in the Solid.Sync repository, WSE Research, 2026.
- [WAC] Web Access Control. W3C Solid Community Group. <https://solidproject.org/TR/wac>
