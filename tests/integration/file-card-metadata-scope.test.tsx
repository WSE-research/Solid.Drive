/**
 * Renders the classic file card against the real LDO dataset, with only the
 * network replaced, to check one rule end to end: what a card shows about a
 * file, and what its Share and Delete pass on, comes from the file's own
 * `index.ttl`.
 *
 * The card's label is how the user picks the file an action applies to.
 * LDO keeps every loaded document in one dataset, so a profile the app
 * loaded to show a name can also contain statements about the user's
 * files. None of them may change a card's label, type, description or
 * publisher, or reach the shared-catalog row and the trash record.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { dataset } from "@ldo/solid-react";
import { DataFactory } from "n3";

const { namedNode } = DataFactory;

const USER_DOC = "https://user.example/profile/card";
const USER = `${USER_DOC}#me`;
const STORAGE = "https://user.example/";
const CATALOG = `${STORAGE}catalog.ttl`;
const SALARY = `${STORAGE}my-solid-app/salary.pdf/`;
const HOLIDAY = `${STORAGE}my-solid-app/holiday.jpg/`;
const OTHER_DOC = "https://other.example/profile";
const NOTES = `${STORAGE}my-solid-app/notes.txt/`;
const LATE_DOC = "https://late.example/profile";

const indexOf = (name: string, mediaType: string, description: string) => `
@prefix schema: <http://schema.org/> .
<> a schema:DigitalDocument ;
  schema:name "${name}" ; schema:description "${description}" ;
  schema:encodingFormat "${mediaType}" ; schema:contentSize "1000" ;
  schema:uploadDate "2026-01-01T00:00:00Z" ; schema:dateModified "2026-02-01T00:00:00Z" ;
  schema:publisher <${USER}> .
`;

const listingOf = (binary: string) => `
@prefix ldp: <http://www.w3.org/ns/ldp#> .
<> a ldp:Container, ldp:BasicContainer ; ldp:contains <index.ttl>, <${binary}> .
`;

const DOCUMENTS: Record<string, string> = {
  [USER_DOC]: `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
<#me> a foaf:Person ; foaf:name "User" ; pim:storage <${STORAGE}> .
`,
  [SALARY]: listingOf("salary.pdf"),
  [`${SALARY}index.ttl`]: indexOf("salary.pdf", "application/pdf", "Payslip"),
  [HOLIDAY]: listingOf("holiday.jpg"),
  [`${HOLIDAY}index.ttl`]: indexOf("holiday.jpg", "image/jpeg", "Beach"),
  // A profile the app loads to show a name. It also describes the user's
  // two files, each with the other one's name.
  [OTHER_DOC]: `
@prefix schema: <http://schema.org/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
<#me> a foaf:Person ; foaf:name "Other" .
<${SALARY}index.ttl> schema:name "holiday.jpg" ; schema:description "Not what it says" ;
  schema:encodingFormat "image/jpeg" ; schema:publisher <${OTHER_DOC}#me> .
<${HOLIDAY}index.ttl> schema:name "old-draft" ; schema:encodingFormat "text/plain" .
`,
  // A file whose own index.ttl leaves description and modified date out.
  [NOTES]: listingOf("notes.txt"),
  [`${NOTES}index.ttl`]: `
@prefix schema: <http://schema.org/> .
<> a schema:DigitalDocument ;
  schema:name "notes.txt" ; schema:encodingFormat "text/plain" ; schema:contentSize "20" ;
  schema:uploadDate "2026-01-01T00:00:00Z" ; schema:publisher <${USER}> .
`,
  // A profile that arrives while the card is already on screen. It renames
  // the file and supplies the fields the file's own index.ttl leaves out.
  [LATE_DOC]: `
@prefix schema: <http://schema.org/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
<#me> a foaf:Person ; foaf:name "Late" .
<${NOTES}index.ttl> schema:name "salary.pdf" ; schema:encodingFormat "application/pdf" ;
  schema:description "Planted description" ; schema:dateModified "1999-01-01T00:00:00Z" ;
  schema:publisher <${LATE_DOC}#me> .
`,
};

const network = (async (input: RequestInfo | URL) => {
  const body = DOCUMENTS[String(input)];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}) as typeof fetch;

vi.mock("@ldo/solid-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ldo/solid-react")>()),
  useSolidAuth: () => ({ session: { webId: USER, isActive: true }, fetch: network }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => [(key: string) => key],
}));

vi.mock("@/shared/contexts/NotificationContext", () => ({
  useNotifications: () => ({ confirm: async () => true, showError: vi.fn(), showSuccess: vi.fn() }),
}));

const softDeleteFile = vi.fn(async (args: Record<string, unknown>) => {
  void args;
  return { ok: true as const, trashItemContainerUri: `${STORAGE}trash/item/` };
});
vi.mock("@/features/file-explorer/services/softDeleteFile", async (importOriginal) => ({
  FILE_CHANGED_DURING_DELETE: (await importOriginal<typeof import("@/features/file-explorer/services/softDeleteFile")>()).FILE_CHANGED_DURING_DELETE,
  softDeleteFile: (args: Record<string, unknown>) => softDeleteFile(args),
}));

const sharePanelProps = vi.fn();
vi.mock("@/features/file-explorer/components/SharePanel/SharePanel-file/SharePanel", () => ({
  SharePanel: (props: Record<string, unknown>) => {
    sharePanelProps(props);
    return <div data-testid="share-panel" />;
  },
}));

// Neither is about metadata; both would start requests of their own.
vi.mock("@/features/file-explorer/hooks/useFileSharing", () => ({ useFileSharing: () => false }));
vi.mock("@/features/file-explorer/hooks/useFilePreview", () => ({ useFilePreview: () => ({ previewUrl: undefined }) }));

import { FileCard } from "@/features/file-explorer/components/FileCard";

/** The card of one file container, found by its position: the label must not be needed to find it. */
const cardOf = (container: HTMLElement, index: number): HTMLElement =>
  container.querySelectorAll<HTMLElement>("file-card")[index];

describe("file cards while another loaded document describes the user's files", () => {
  beforeEach(async () => {
    softDeleteFile.mockClear();
    sharePanelProps.mockClear();
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: network });
    // The order every folder opened after start-up sees: the user's profile
    // and the other document are in the dataset before the cards load.
    await dataset.getResource(USER_DOC).read();
    await dataset.getResource(OTHER_DOC).read();
  });

  async function renderBothCards() {
    const view = render(
      <>
        <FileCard containerUri={SALARY} catalogUri={CATALOG} />
        <FileCard containerUri={HOLIDAY} catalogUri={CATALOG} />
      </>,
    );
    await waitFor(() => {
      expect(view.container.querySelectorAll(".file-card__name")).toHaveLength(2);
    });
    return view.container;
  }

  it("each card shows the name, type and description of its own index.ttl", async () => {
    const container = await renderBothCards();

    const salary = within(cardOf(container, 0));
    expect(salary.getByText("salary.pdf")).toBeInTheDocument();
    expect(salary.getByText("application/pdf")).toBeInTheDocument();
    expect(salary.getByText("Payslip")).toBeInTheDocument();
    expect(salary.queryByText("holiday.jpg")).not.toBeInTheDocument();
    expect(salary.queryByText("Not what it says")).not.toBeInTheDocument();

    const holiday = within(cardOf(container, 1));
    expect(holiday.getByText("holiday.jpg")).toBeInTheDocument();
    expect(holiday.getByText("image/jpeg")).toBeInTheDocument();
    expect(holiday.queryByText("old-draft")).not.toBeInTheDocument();
  });

  it("Delete on a card moves the file its label names to the Recycle Bin, recorded under its own name and type", async () => {
    const container = await renderBothCards();

    fireEvent.click(within(cardOf(container, 0)).getByRole("button", { name: "fileCard.delete" }));

    await waitFor(() => expect(softDeleteFile).toHaveBeenCalledTimes(1));
    expect(softDeleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        containerUri: SALARY,
        storageRootUri: STORAGE,
        ownerWebId: USER,
        entry: expect.objectContaining({
          metadataUri: `${SALARY}index.ttl`,
          title: "salary.pdf",
          description: "Payslip",
          mediaType: "application/pdf",
          byteSize: 1000,
          modified: "2026-02-01T00:00:00Z",
        }),
      }),
    );
  });

  it("Share on a card offers the file its label names, with its own name and type for the shared catalog", async () => {
    const container = await renderBothCards();

    fireEvent.click(within(cardOf(container, 1)).getByRole("button", { name: "fileCard.share" }));

    await waitFor(() => expect(screen.getByTestId("share-panel")).toBeInTheDocument());
    expect(sharePanelProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        containerUri: HOLIDAY,
        sharedEntry: expect.objectContaining({
          metadataUri: `${HOLIDAY}index.ttl`,
          title: "holiday.jpg",
          description: "Beach",
          mediaType: "image/jpeg",
        }),
      }),
    );
  });

  it("the info panel names the publisher the file's own index.ttl names", async () => {
    const container = await renderBothCards();

    fireEvent.click(within(cardOf(container, 0)).getByRole("button", { name: "fileCard.info" }));

    const salary = within(cardOf(container, 0));
    await waitFor(() => expect(salary.getByText("User")).toBeInTheDocument());
    expect(salary.queryByText("Other")).not.toBeInTheDocument();
  });
});

describe("a file card on screen while another document that describes the file is loaded", () => {
  beforeEach(async () => {
    softDeleteFile.mockClear();
    sharePanelProps.mockClear();
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: network });
    await dataset.getResource(USER_DOC).read();
  });

  it("keeps the card's name and type, and lends it none of the fields its own index.ttl leaves out", async () => {
    const view = render(<FileCard containerUri={NOTES} catalogUri={CATALOG} />);
    await waitFor(() => expect(view.container.querySelector(".file-card__name")).toHaveTextContent("notes.txt"));

    await act(async () => {
      await dataset.getResource(LATE_DOC).read();
    });
    // The statements are in the dataset now: a read across all documents would show them.
    expect(dataset.match(null, null, null, namedNode(LATE_DOC)).size).toBeGreaterThan(0);

    const card = within(cardOf(view.container, 0));
    expect(card.getByText("notes.txt")).toBeInTheDocument();
    expect(card.getByText("text/plain")).toBeInTheDocument();
    expect(card.queryByText("salary.pdf")).not.toBeInTheDocument();
    expect(card.queryByText("application/pdf")).not.toBeInTheDocument();
    expect(card.queryByText("Planted description")).not.toBeInTheDocument();

    fireEvent.click(card.getByRole("button", { name: "fileCard.info" }));
    await waitFor(() => expect(card.getByText("User")).toBeInTheDocument());
    expect(card.queryByText("Late")).not.toBeInTheDocument();
  });

  it("Delete and Share pass on only what the file's own index.ttl states", async () => {
    const view = render(<FileCard containerUri={NOTES} catalogUri={CATALOG} />);
    await waitFor(() => expect(view.container.querySelector(".file-card__name")).toHaveTextContent("notes.txt"));
    await act(async () => {
      await dataset.getResource(LATE_DOC).read();
    });
    const card = within(cardOf(view.container, 0));

    const ownRow = {
      metadataUri: `${NOTES}index.ttl`,
      title: "notes.txt",
      description: "",
      mediaType: "text/plain",
      byteSize: 20,
      // The file's own index.ttl states no modified date, so the upload date stands in.
      modified: "2026-01-01T00:00:00Z",
    };

    fireEvent.click(card.getByRole("button", { name: "fileCard.share" }));
    await waitFor(() => expect(screen.getByTestId("share-panel")).toBeInTheDocument());
    expect(sharePanelProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ containerUri: NOTES, sharedEntry: expect.objectContaining(ownRow) }),
    );

    fireEvent.click(card.getByRole("button", { name: "fileCard.delete" }));
    await waitFor(() => expect(softDeleteFile).toHaveBeenCalledTimes(1));
    expect(softDeleteFile).toHaveBeenCalledWith(
      expect.objectContaining({ containerUri: NOTES, entry: expect.objectContaining(ownRow) }),
    );
  });
});
