/**
 * File card component for displaying uploaded files with metadata.
 *
 * @packageDocumentation
 */

import { useMemo, useCallback, useState } from "react";
import type { FunctionComponent } from "react";
import { useResource, useSolidAuth } from "@ldo/solid-react";
import { useTranslation } from "react-i18next";
import { useFileMetadata } from "@/features/file-explorer/hooks/useFileMetadata";
import type { FileMetadata } from "@/features/file-explorer/hooks/useFileMetadata";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { profileStorageRoot } from "@/infrastructure/solid/profileFacts";
import { isLoadable, isReadable, isSolidContainer } from "@/infrastructure/solid/resourceGuards";
import { formatBytes } from "@/shared/utils/formatBytes";
import type { SolidLeaf } from "@ldo/connected-solid";
import { deleteResource } from "@/features/file-explorer/services/deleteResource";
import { softDeleteFile } from "@/features/file-explorer/services/softDeleteFile";
import { isDeleteProtected } from "@/features/file-explorer/services/deleteProtection";
import { getFileTypeInfo, resolveClass } from "@/infrastructure/validation/fileTypeRegistry";
import { SharePanel } from "@/features/file-explorer/components/SharePanel";
import { getAppContainerUri } from "@/infrastructure/solid/sharedCatalog";
import { useFileSharing } from "@/features/file-explorer/hooks/useFileSharing";
import { useFilePreview } from "@/features/file-explorer/hooks/useFilePreview";
import { useGuardedSoftDelete } from "@/features/file-explorer/hooks/useGuardedSoftDelete";
import { DEFAULT_LOCALE, DATE_FORMAT_OPTIONS, DEFAULT_FILE_TYPE_URI, CONTENT_TYPES } from "@/config";
import type { SharedEntry } from "@/types";
import { FileMediaPreview } from "./FileMediaPreview";
import { FileCardInfoPanel } from "./FileCardInfoPanel";

function resolveFileClassUri(encodingFormat: string | null | undefined): string {
  const mimeType = encodingFormat ?? "";
  return mimeType ? resolveClass(mimeType) : DEFAULT_FILE_TYPE_URI;
}

/**
 * Builds the {@link SharedEntry} catalog payload used by sharing and
 * soft-delete flows to preserve a consistent snapshot of file metadata.
 *
 * @internal
 */
function buildCatalogRow(
  metadataUri: string,
  binaryUri: string | undefined,
  classUri: string,
  fileMeta: FileMetadata,
): SharedEntry {
  return {
    metadataUri,
    binaryUri: binaryUri ?? metadataUri,
    classUri,
    mediaType: fileMeta.encodingFormat ?? CONTENT_TYPES.OCTET_STREAM,
    byteSize: parseInt(fileMeta.contentSize ?? "0", 10),
    title: fileMeta.name ?? metadataUri.split("/").pop()!,
    description: fileMeta.description ?? "",
    modified: fileMeta.dateModified ?? fileMeta.uploadDate ?? new Date().toISOString(),
  };
}

/**
 * Props for the FileCard component.
 */
type FileCardProps = {
  containerUri: string;
  catalogUri: string;
  readOnly?: boolean;
  /**
   * The catalog row the card is shown for, if any. With a row, Move to
   * bin and Share act only when the container holds that one file;
   * without one, the card stands for the container as it is listed.
   */
  catalogRow?: { uri: string; accessURL?: string };
};

/**
 * Renders a file card from index.ttl metadata.
 * Shows a preview when possible, with download, share, and delete options.
 *
 * @param props - Component props
 * @param props.containerUri - URI of the file container
 * @param props.catalogUri - URI of the DCAT catalog
 * @param props.readOnly - Whether to hide edit controls
 * @param props.catalogRow - The catalog row the card is shown for, if any
 *
 * @public
 */
export const FileCard: FunctionComponent<FileCardProps> = ({ containerUri, catalogUri, readOnly = false, catalogRow }) => {
  const [translate] = useTranslation();
  const metadataUri = `${containerUri}index.ttl`;

  const metadataResource = useResource(metadataUri);
  const containerResource = useResource(containerUri);
  // Name, type, size, dates and publisher come from the file's own
  // index.ttl only. The card's label is how the user picks the file that
  // Share and Delete act on, and the same values go into the shared-catalog
  // row and the trash record, so no other loaded document may supply them.
  const fileMeta = useFileMetadata(metadataUri);
  const publisherWebId = fileMeta?.publisher;
  const publisherProfile = useProfileFacts(publisherWebId);
  const publisherName = publisherProfile?.fn ?? publisherProfile?.name ?? publisherWebId;
  const { session, fetch: solidFetch } = useSolidAuth();
  const [showInfo, setShowInfo] = useState(false);
  const [showShare, setShowShare] = useState(false);

  // Contacts and storage root come from the owner's own profile document
  // only; no other loaded document can add a contact or redirect the
  // Recycle Bin to another server.
  const ownerProfile = useProfileFacts(session.webId);
  const contacts = useMemo(() => [...(ownerProfile?.knows ?? [])], [ownerProfile]);
  const ownerStorageRoot = profileStorageRoot(ownerProfile);
  const appContainerUri = ownerStorageRoot ? getAppContainerUri(ownerStorageRoot) : null;

  const isShared = useFileSharing(containerUri, solidFetch);

  const binaryUri = useMemo(() => {
    if (isSolidContainer(containerResource)) {
      const leaf = containerResource.children().find(
        (child): child is SolidLeaf => !isSolidContainer(child) && !child.uri.endsWith("index.ttl")
      );
      if (leaf) return leaf.uri;
    }

    /**
     * The metadata does not name the binary resource URL, so it cannot
     * be resolved until containerResource is recognized as a SolidContainer.
     */
    return undefined;
  }, [containerResource]);

  const { previewUrl, previewKind } = useFilePreview(binaryUri, fileMeta?.encodingFormat);

  const { runGuardedDelete } = useGuardedSoftDelete();
  // What the Pod or the app needs is never deleted; the services refuse it
  // too, and the card does not offer the action for it.
  const protectionContext = useMemo(
    () => ({ storageRootUri: ownerStorageRoot, webId: session.webId, catalogUri }),
    [ownerStorageRoot, session.webId, catalogUri],
  );
  const canDelete = !readOnly && !isDeleteProtected(containerUri, protectionContext);

  const classUri = resolveFileClassUri(fileMeta?.encodingFormat);
  const sharedEntry = useMemo(
    () => (fileMeta ? buildCatalogRow(metadataUri, binaryUri, classUri, fileMeta) : null),
    [metadataUri, binaryUri, classUri, fileMeta]
  );

  const handleDelete = useCallback(() => {
    // Soft delete requires file metadata, the owner's storage root and WebID.
    // If any of these are missing, fall back to a hard delete.
    const canSoftDelete = fileMeta && ownerStorageRoot && session.webId;
    return runGuardedDelete({
      resourceUri: containerUri,
      confirmMessage: translate(canSoftDelete ? "fileCard.deleteConfirm" : "fileCard.deleteConfirmPermanent"),
      failedMessage: translate("fileCard.deleteFail"),
      run: () =>
        canSoftDelete
          ? softDeleteFile({
              containerUri,
              storageRootUri: ownerStorageRoot,
              catalogUri,
              entry: buildCatalogRow(metadataUri, binaryUri, classUri, fileMeta),
              catalogRow,
              ownerWebId: session.webId,
              fetch: solidFetch,
            })
          : deleteResource({ containerUri, metadataUri, catalogUri, fetch: solidFetch, protect: protectionContext, singleFileOnly: true }),
    });
  }, [
    runGuardedDelete,
    translate,
    fileMeta,
    ownerStorageRoot,
    session.webId,
    containerUri,
    catalogUri,
    metadataUri,
    binaryUri,
    classUri,
    catalogRow,
    solidFetch,
    protectionContext,
  ]);

  // Permanently deletes the resource, bypassing the soft-delete flow used by handleDelete.
  const handleDeletePermanently = useCallback(
    () =>
      runGuardedDelete({
        resourceUri: containerUri,
        confirmMessage: translate("fileCard.deleteConfirmPermanent"),
        failedMessage: translate("fileCard.deleteFail"),
        // A card stands for one file. A folder that only looks like one is not deleted for good from here.
        run: () => deleteResource({ containerUri, metadataUri, catalogUri, fetch: solidFetch, protect: protectionContext, singleFileOnly: true }),
      }),
    [runGuardedDelete, translate, containerUri, metadataUri, catalogUri, solidFetch, protectionContext],
  );

  const isMetaLoading =
    (isLoadable(metadataResource) && (metadataResource.isLoading() || metadataResource.isUnfetched())) ||
    (isReadable(metadataResource) && metadataResource.isReading());

  if (isMetaLoading) {
    return (
      <file-card className="file-card--loading">
        <div className="spinner spinner--medium" />
        {translate("fileCard.loading")}
      </file-card>
    );
  }

  if (readOnly && isLoadable(metadataResource) && metadataResource.isFetched() && !fileMeta?.uploadDate) {
    return null;
  }

  if (!fileMeta) {
    const folderName = decodeURIComponent(containerUri.replace(/\/$/, "").split("/").pop()!);
    const fallbackDownloadName = binaryUri?.split("/").pop();
    return (
      <file-card>
        <p className="file-card__name">{folderName}</p>
        {binaryUri && (
          <file-card-meta>
            <span className="file-card__date">{translate("fileCard.noMetadata")}</span>
            <a className="btn btn--ghost btn--small" href={binaryUri} download={fallbackDownloadName}>
              {translate("fileCard.download")}
            </a>
          </file-card-meta>
        )}
      </file-card>
    );
  }

  const handleToggleInfo = () => setShowInfo((current) => !current);
  const handleToggleShare = () => setShowShare((current) => !current);
  const downloadHref = previewUrl ?? binaryUri;
  const downloadFileName = fileMeta.name ?? binaryUri?.split("/").pop();

  const uploadedAt = fileMeta.uploadDate
    ? new Date(fileMeta.uploadDate).toLocaleDateString(DEFAULT_LOCALE, DATE_FORMAT_OPTIONS)
    : "";
  const dateModified = fileMeta.dateModified
    ? new Date(fileMeta.dateModified).toLocaleDateString(DEFAULT_LOCALE, DATE_FORMAT_OPTIONS)
    : "";

  const fileType = getFileTypeInfo(classUri);

  const infoButtonLabel = showInfo ? translate("fileCard.hideInfo") : translate("fileCard.info");
  const shareButtonLabel = showShare ? translate("fileCard.hideShare") : translate("fileCard.share");
  const sharedIconTitle = translate("fileCard.shared");

  return (
    <file-card>
      {fileMeta.name && (
        <file-card-header>
          <p className="file-card__name">{fileMeta.name}</p>
          {isShared && (
            <span title={sharedIconTitle} className="file-card__shared" />
          )}
        </file-card-header>
      )}

      <file-card-body>
        {previewUrl && (
          <FileMediaPreview
            previewUrl={previewUrl}
            kind={previewKind}
            name={fileMeta.name}
          />
        )}

        {fileMeta.description && (
          <p className="file-card__description">{fileMeta.description}</p>
        )}

        <file-card-info>
          {fileMeta.encodingFormat && <span className="file-card__type">{fileMeta.encodingFormat}</span>}
          {fileMeta.contentSize && <span className="file-card__size">{formatBytes(fileMeta.contentSize)}</span>}
        </file-card-info>
      </file-card-body>

      <file-card-meta>
        <span className="file-card__date">{uploadedAt}</span>
        <file-card-actions>
          <button className="btn btn--ghost btn--small" onClick={handleToggleInfo}>
            {infoButtonLabel}
          </button>
          {!readOnly && (
            <button className="btn btn--ghost btn--small" onClick={handleToggleShare}>
              {shareButtonLabel}
            </button>
          )}
          {downloadHref && (
            <a
              className="btn btn--ghost btn--small"
              href={downloadHref}
              download={downloadFileName}
            >
              {translate("fileCard.download")}
            </a>
          )}
          {canDelete && (
            <button className="btn btn--ghost btn--small" onClick={handleDelete}>{translate("fileCard.delete")}</button>
          )}
          {canDelete && (
            <button className="btn btn--delete" onClick={handleDeletePermanently}>
              {translate("fileCard.deletePermanently")}
            </button>
          )}
        </file-card-actions>
      </file-card-meta>

      {!readOnly && showShare && appContainerUri && sharedEntry && (
        <SharePanel
          containerUri={containerUri}
          catalogUri={catalogUri}
          appContainerUri={appContainerUri}
          contacts={contacts}
          sharedEntry={sharedEntry}
          storageRootUri={ownerStorageRoot}
          catalogRow={catalogRow}
        />
      )}

      {showInfo && (
        <FileCardInfoPanel
          name={fileMeta.name}
          description={fileMeta.description}
          encodingFormat={fileMeta.encodingFormat}
          contentSize={fileMeta.contentSize}
          isPartOf={fileMeta.isPartOf ? { "@id": fileMeta.isPartOf } : undefined}
          uploadedAt={uploadedAt}
          dateModified={dateModified}
          fileType={fileType}
          publisherName={publisherName}
          publisherWebId={publisherWebId}
        />
      )}
    </file-card>
  );
};
