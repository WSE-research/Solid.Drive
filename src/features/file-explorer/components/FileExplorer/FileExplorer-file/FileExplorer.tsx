/**
 * Main file explorer component for browsing and managing Pod files.
 *
 * @packageDocumentation
 */

import { useState, Fragment, useCallback, useEffect, useRef } from "react";
import type { DragEvent, FunctionComponent } from "react";
import { useResource, useSolidAuth } from "@ldo/solid-react";
import { useTranslation } from "react-i18next";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { isSolidContainer, isReloadable } from "@/infrastructure/solid/resourceGuards";
import { SharedWithMeSection } from "@/features/file-explorer/components/SharedWithMeSection";
import { FileUpload } from "@/features/file-explorer/components/FileUpload";
import { isVisibleContainer, isVisibleLeafOfPod } from "@/features/file-explorer/services/fileFilter";
import { useNotifications } from "@/shared/contexts/NotificationContext";
import { STORAGE_RETRY_DELAY_MS } from "@/config";
import { useDriveInitialization } from "@/features/file-explorer/hooks/useDriveInitialization";
import { useContacts } from "@/features/file-explorer/hooks/useContacts";
import { useCatalogBreadcrumbs } from "@/features/file-explorer/hooks/useCatalogBreadcrumbs";
import { useFileSearch } from "@/features/file-explorer/hooks/useFileSearch";
import { useUploadQueue } from "@/features/file-explorer/hooks/useUploadQueue";
import { NewFolderInput } from "@/features/file-explorer/components/NewFolderInput";
import { SearchInput } from "@/features/file-explorer/components/SearchInput";
import { SearchResults } from "@/features/file-explorer/components/SearchResults";
import { DropZone } from "@/features/file-explorer/components/DropZone";
import { CatalogProblemNotice } from "@/features/file-explorer/components/CatalogProblemNotice";
import { UploadTray } from "@/features/file-explorer/components/UploadTray";
import { hasUnsupportedFolderDrop } from "@/features/file-explorer/services/dragAndDrop";
import { createDownloadUrl } from "@/features/file-explorer/services/previewSource";
import { DriveFileList } from "./DriveFileList";
import type { SolidLeaf } from "@ldo/connected-solid";

/**
 * Props for the FileExplorer component.
 */
interface FileExplorerProps {
  storageRetryDelayMs?: number;
}

/**
 * Main file explorer component.
 * Handles session state, navigation, data loading, folder browsing,
 * uploads, and file display. Provides pod-wide search that replaces the
 * folder listing with a flat results view while a query is active.
 * Shows shared files from contacts.
 *
 * @public
 */
export const FileExplorer: FunctionComponent<FileExplorerProps> = ({
  storageRetryDelayMs = STORAGE_RETRY_DELAY_MS,
}) => {
  const [translate] = useTranslation();
  const { session, fetch: solidFetch } = useSolidAuth();
  const { showError } = useNotifications();
  const [isReloading, setIsReloading] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showUpload, setShowUpload] = useState(false);

  const profile = useProfileFacts(session.webId);

  const {
    appContainerUri,
    storageRootUri,
    currentUri,
    rootLabel,
    noStorageDetected,
    handleRetryStorage,
    handleNavigate,
    handleBreadcrumbClick,
  } = useDriveInitialization(storageRetryDelayMs);
  const contacts = useContacts();

  const {
    catalogUri,
    profileHasCatalog,
    catalogEntries,
    catalogContainerUris,
    catalogFileRows,
    folderTitles,
    breadcrumbs,
    catalogProblem,
  } = useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel });
  const [searchQuery, setSearchQuery] = useState("");
  const { debouncedQuery, results: searchResults } = useFileSearch(catalogEntries, searchQuery);
  const isSearching = debouncedQuery.length > 0;

  // Live updates: see the matching comment in MyFilesView for what
  // `subscribe: true` does and how it degrades when the pod does not
  // implement the notifications protocol.
  const currentContainer = useResource(currentUri, { subscribe: true });

  const [dragState, setDragState] = useState<"idle" | "over-panel" | "over-card">("idle");
  const dragCounterRef = useRef(0);
  const [prefilledFile, setPrefilledFile] = useState<File | undefined>();
  const safeCatalogUri = catalogUri ?? "";
  const {
    items: uploadItems,
    enqueueInstant,
    dismiss: dismissUpload,
    retry: retryUpload,
  } = useUploadQueue({ catalogUri: safeCatalogUri, profileHasCatalog, catalogEntries, storageRootUri });
  const isOverPanel = dragState === "over-panel";

  const currentFolderLabel =
    breadcrumbs.length > 0
      ? breadcrumbs[breadcrumbs.length - 1].label
      : translate("fileExplorer.myDrive");

  const handleDragEnter = useCallback((event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    setDragState((current) => (current === "over-card" ? "over-card" : "over-panel"));
  }, []);

  const handleDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
  }, []);

  const handleDragLeave = useCallback(() => {
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragState("idle");
  }, []);

  const dispatchDrop = useCallback((files: File[], destinationUri: string, destinationLabel: string) => {
    if (files.length === 0) return;
    if (files.length === 1) {
      setPrefilledFile(files[0]);
      setShowUpload(true);
    } else {
      enqueueInstant(files, destinationUri, destinationLabel);
    }
  }, [enqueueInstant]);

  const handlePanelDrop = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragCounterRef.current = 0;
    setDragState("idle");
    if (!currentContainer || isSearching) return;
    if (hasUnsupportedFolderDrop(event.dataTransfer)) {
      showError(translate("fileExplorer.unsupportedFolderDrop"));
      return;
    }
    if (!currentUri) return;
    const files = Array.from(event.dataTransfer.files);
    dispatchDrop(files, currentUri, currentFolderLabel);
  }, [currentContainer, currentUri, currentFolderLabel, dispatchDrop, isSearching, showError, translate]);

  const handleFolderDragOverChange = useCallback((isOver: boolean) => {
    setDragState(isOver ? "over-card" : "over-panel");
  }, []);

  const handleFolderDrop = useCallback((files: File[], targetUri: string, dataTransfer: DataTransfer | null) => {
    dragCounterRef.current = 0;
    setDragState("idle");
    if (isSearching) return;
    if (hasUnsupportedFolderDrop(dataTransfer)) {
      showError(translate("fileExplorer.unsupportedFolderDrop"));
      return;
    }
    const folderLabel = folderTitles.get(targetUri) ?? decodeURIComponent(targetUri.replace(/\/$/, "").split("/").pop() ?? "");
    dispatchDrop(files, targetUri, folderLabel);
  }, [dispatchDrop, isSearching, showError, translate, folderTitles]);

  /** Download a file via the session and trigger a browser save. */
  const handleDownload = useCallback(async (entry: SolidLeaf, fileName: string) => {
    try {
      const response = await solidFetch(entry.uri);
      if (!response.ok) {
        showError(`Download failed: ${response.status} ${response.statusText}`);
        return;
      }
      // Typed as plain binary, never as what the server sent, so the URL is
      // saved and never shown as a page of the app.
      const blobUrl = createDownloadUrl(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      showError(`Download failed: ${(err as Error).message}`);
    }
  }, [solidFetch, showError]);

  /** Reload the current folder from the pod. */
  const handleReload = useCallback(async () => {
    if (!currentContainer || !isReloadable(currentContainer)) return;
    setIsReloading(true);
    try {
      await currentContainer.reload();
    } finally {
      setIsReloading(false);
    }
  }, [currentContainer]);

  const handleNewFolderDone = useCallback(() => {
    setShowNewFolder(false);
    setShowAddMenu(false);
  }, []);

  const handleToggleAddMenu = useCallback(() => {
    setShowAddMenu((prev) => !prev);
  }, []);

  const handleSelectNewFolder = useCallback(() => {
    setShowNewFolder(true);
    setShowAddMenu(false);
  }, []);

  const handleSelectUploadFiles = useCallback(() => {
    setShowUpload(true);
    setShowAddMenu(false);
  }, []);

  const handleUploadDone = useCallback(() => {
    setShowUpload(false);
    setPrefilledFile(undefined);
  }, []);

  useEffect(() => {
    if (!showAddMenu) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAddMenu(false);
    };
    const handleMouseDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("add-menu")) setShowAddMenu(false);
    };
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [showAddMenu]);

  // Close any open form/menu left over from the previous folder. Tracked
  // during render via the previous currentUri, the pattern this project
  // uses instead of an effect that calls setState on mount.
  const [previousUri, setPreviousUri] = useState(currentUri);
  if (previousUri !== currentUri) {
    setPreviousUri(currentUri);
    setShowNewFolder(false);
    setShowUpload(false);
    setShowAddMenu(false);
  }

  if (!session.isActive) {
    return (
      <drive-gate>
        <drive-gate-icon>✦</drive-gate-icon>
        <p>{translate("fileExplorer.loginPrompt")}</p>
      </drive-gate>
    );
  }

  if (noStorageDetected) {
    return (
      <drive-error>
        <drive-error-icon>⚠</drive-error-icon>
        <p>{translate("fileExplorer.noStorageFound")}</p>
        <button className="btn btn--ghost btn--small" onClick={handleRetryStorage}>
          {translate("fileExplorer.retry")}
        </button>
      </drive-error>
    );
  }

  if (!currentContainer) {
    return (
      <drive-loading>
        <div className="spinner" />
        <span>{translate("fileExplorer.connecting")}</span>
      </drive-loading>
    );
  }

  const isInAppFolder = currentUri === appContainerUri;
  const entries = isSolidContainer(currentContainer) ? currentContainer.children() : [];
  const folderEntries = entries
    .filter(isSolidContainer)
    .filter((entry) => isVisibleContainer(entry, storageRootUri ?? ""));
  const leafEntries = entries
    .filter((entry) => !isSolidContainer(entry))
    .filter((entry) => isVisibleLeafOfPod(entry as SolidLeaf, storageRootUri)) as SolidLeaf[];

  return (
    <main
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handlePanelDrop}
    >
      <SearchInput value={searchQuery} onChange={setSearchQuery} />
      <CatalogProblemNotice problem={catalogProblem} catalogUri={catalogUri} />
      <DropZone visible={isOverPanel} destinationLabel={currentFolderLabel} />
      {isSearching ? (
        <SearchResults
          query={debouncedQuery}
          results={searchResults}
          catalogUri={catalogUri ?? ""}
          rowContext={{ storageRootUri, webId: session.webId, catalogUri }}
        />
      ) : (
        <>
          {showUpload && isSolidContainer(currentContainer) && catalogUri && storageRootUri && (
            <FileUpload
              mainContainer={currentContainer}
              catalogUri={catalogUri}
              profileHasCatalog={profileHasCatalog}
              storageRootUri={storageRootUri}
              catalogEntries={catalogEntries}
              onUploadSuccess={handleUploadDone}
              prefilledFile={prefilledFile}
            />
          )}

          {breadcrumbs.length > 1 && (
            <nav className="breadcrumb">
              {breadcrumbs.map((crumb, index) => (
                <Fragment key={crumb.uri}>
                  {index > 0 && <span className="breadcrumb__sep">›</span>}
                  <button
                    className={`breadcrumb__item${index === breadcrumbs.length - 1 ? " breadcrumb__item--active" : ""}`}
                    onClick={() => handleBreadcrumbClick(index, crumb.uri)}
                    disabled={index === breadcrumbs.length - 1}
                  >
                    {crumb.label}
                  </button>
                </Fragment>
              ))}
            </nav>
          )}

          <files-section-header>
            <p className="files-section-label">
              {isInAppFolder ? translate("fileExplorer.yourFiles") : translate("fileExplorer.podContents")}
            </p>
            <div className="files-section-actions">
              <button className="btn btn--ghost btn--small" onClick={handleReload} disabled={isReloading}>
                {isReloading ? (
                  <>
                    <div className="spinner spinner--small" />
                    {translate("fileExplorer.reloading")}
                  </>
                ) : (
                  <>
                    <span className="icon--refresh" />
                    {translate("fileExplorer.refresh")}
                  </>
                )}
              </button>
              <add-menu>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={handleToggleAddMenu}
                  aria-haspopup="menu"
                  aria-expanded={showAddMenu}
                >
                  {translate("fileExplorer.add")} ▾
                </button>
                {showAddMenu && (
                  <add-menu-dropdown>
                    <button type="button" className="add-menu__item" onClick={handleSelectNewFolder}>
                      {translate("fileExplorer.newFolder")}
                    </button>
                    <button type="button" className="add-menu__item" onClick={handleSelectUploadFiles}>
                      {translate("fileExplorer.uploadFiles")}
                    </button>
                  </add-menu-dropdown>
                )}
              </add-menu>
            </div>
          </files-section-header>

          {showNewFolder && isSolidContainer(currentContainer) && catalogUri && storageRootUri && (
            <NewFolderInput
              parentContainer={currentContainer}
              catalogUri={catalogUri}
              profileHasCatalog={profileHasCatalog}
              folderTitles={folderTitles}
              storageRootUri={storageRootUri}
              onDone={handleNewFolderDone}
            />
          )}

          <DriveFileList
            folderEntries={folderEntries}
            leafEntries={leafEntries}
            isInAppFolder={isInAppFolder}
            catalogUri={catalogUri ?? ""}
            catalogContainerUris={catalogContainerUris}
            catalogFileRows={catalogFileRows}
            folderTitles={folderTitles}
            storageRootUri={storageRootUri}
            ownerWebId={session.webId}
            onNavigate={handleNavigate}
            onDownload={handleDownload}
            onFolderDrop={handleFolderDrop}
            onFolderDragOverChange={handleFolderDragOverChange}
          />

          <SharedWithMeSection contacts={contacts} ownerWebId={session.webId ?? ""} />
        </>
      )}
      <UploadTray items={uploadItems} onDismiss={dismissUpload} onRetry={retryUpload} />
    </main>
  );
};
