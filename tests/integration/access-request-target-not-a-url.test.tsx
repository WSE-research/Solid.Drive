/**
 * A file request whose target Turtle accepts as an IRI but that is not a
 * URL, rendered through the real request provider inside an error
 * boundary like the one around the app shell.
 *
 * The provider reviews every request against the owner's catalog while it
 * renders. A request is somebody else's document, so no value in it may
 * make that review throw: the app has to stay up, and the request has to
 * be shown as one that cannot be approved, so it can still be denied.
 */
import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import i18n from "@/app/i18n";
import en from "@/app/locales/en.json";

const ROOT = "https://owner.example/";
const OWNER = `${ROOT}profile/card#me`;
const APP = `${ROOT}my-solid-app/`;
const CATALOG = `${ROOT}catalog.ttl`;
const INBOX = `${ROOT}inbox/`;
const MESSAGE = `${INBOX}msg-1`;
const REQUESTER = "https://requester.example/profile/card#me";
const PHOTO_CONTAINER = `${APP}holiday.png/`;

const CATALOG_TTL = `
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <https://purl.org/solid-drive/catalog#> .
<${CATALOG}> a dcat:Catalog ; dcat:dataset <${ROOT}>, <${PHOTO_CONTAINER}index.ttl> .
<${ROOT}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${OWNER}> .
<${PHOTO_CONTAINER}index.ttl> a dcat:Dataset, sd:File ; dcterms:conformsTo <http://schema.org/ImageObject> ;
  dcterms:title "Holiday photo" ; sd:hasParent <${APP}> ; dcterms:publisher <${OWNER}> .
`;

const requestFor = (target: string) => `
@prefix acl: <http://www.w3.org/ns/auth/acl#> .
@prefix sa: <http://www.w3.org/ns/solid/access#> .
<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${target}> .
`;

/** An in-memory pod with one message in the owner's inbox. */
function makePod(message: string) {
  const documents = new Map<string, string>([
    [`${ROOT}profile/card`, `<#me> <http://www.w3.org/ns/ldp#inbox> <${INBOX}> .`],
    [INBOX, `<> <http://www.w3.org/ns/ldp#contains> <${MESSAGE}> .`],
    [MESSAGE, message],
    [CATALOG, CATALOG_TTL],
  ]);
  const writes: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).split("#")[0];
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      writes.push(`${method} ${url}`);
      return new Response(null, { status: 403 });
    }
    return documents.has(url) ? new Response(documents.get(url), { status: 200 }) : new Response(null, { status: 404 });
  });
  return { fetch, writes };
}

let pod: ReturnType<typeof makePod>;

vi.mock("@ldo/solid-react", () => ({
  useSolidAuth: () => ({ fetch: pod.fetch }),
}));

// The sender's profile is not what this test is about; its card shows a name.
vi.mock("@/features/profile/hooks/useRequesterProfile", () => ({
  useRequesterProfile: () => ({ profile: undefined, profileLoading: false, displayName: "Requester", avatarUrl: undefined }),
}));

// No notification channel in this test; the provider loads the inbox once.
vi.mock("@/infrastructure/inbox/inboxSubscription", () => ({
  subscribeToInbox: async () => {
    throw new Error("no notification channel");
  },
}));

import { ErrorBoundary } from "@/shared/components/ErrorBoundary";
import { NotificationProvider } from "@/shared/contexts/NotificationContext";
import { RequestNotificationsProvider } from "@/features/profile/contexts/RequestNotificationsContext";
import { RequestsList } from "@/features/onedrive-layout/components/views/RequestsView/RequestsView-file/RequestsList";

function renderApp() {
  return render(
    <NotificationProvider>
      <ErrorBoundary fallback={<p data-testid="shell-fallback">{en.errorBoundary.message}</p>}>
        <RequestNotificationsProvider ownerWebId={OWNER} storageRoot={ROOT} catalogUri={CATALOG}>
          <main data-testid="app-content">
            <RequestsList />
          </main>
        </RequestNotificationsProvider>
      </ErrorBoundary>
    </NotificationProvider>,
  );
}

describe("a file request whose target is an IRI but not a URL", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it.each([
    ["a port out of range", "https://x:99999/"],
    ["a port that is not a number", "https://a:b/"],
    ["no host", "https://:80/"],
    ["a host that is not valid percent-encoding", "https://%zz/"],
  ])("keeps the app up and shows the request as not approvable (%s)", async (_label, target) => {
    pod = makePod(requestFor(target));
    renderApp();

    await waitFor(() => expect(pod.fetch).toHaveBeenCalledWith(CATALOG, expect.anything()));
    await waitFor(() => expect(screen.getByTestId("request-card")).toHaveAttribute("data-invalid", "true"));

    const card = screen.getByTestId("request-card");
    expect(screen.queryByTestId("shell-fallback")).not.toBeInTheDocument();
    expect(screen.getByTestId("app-content")).toBeInTheDocument();
    expect(within(card).getByRole("note")).toHaveTextContent(
      `${en.requestsPanel.invalidRequest} ${en.requestsPanel.invalidTarget}`,
    );
    expect(within(card).queryByRole("button", { name: en.requestsPanel.approve })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: en.requestsPanel.deny })).toBeEnabled();
    expect(pod.writes).toEqual([]);
  });
});
