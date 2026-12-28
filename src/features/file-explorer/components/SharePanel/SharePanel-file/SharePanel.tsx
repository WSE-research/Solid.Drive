/**
 * Share panel for managing file access permissions.
 *
 * @packageDocumentation
 */

import { useEffect } from "react";
import type { FunctionComponent } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { useTranslation } from "react-i18next";
import { useAclManager } from "@/features/sharing/hooks/useAclManager";
import { Avatar } from "@/shared/components/Avatar";
import { useContactProfile } from "@/shared/hooks/useContactProfile";
import type { SharedEntry } from "@/types";

/**
 * Row displaying a user who has been granted access.
 *
 * @internal
 */
const GranteeRow: FunctionComponent<{ webId: string; onRevoke: () => void; disabled: boolean }> = ({
  webId,
  onRevoke,
  disabled,
}) => {
  const [translate] = useTranslation();
  const { displayName, avatarUrl, initial, isLoading } = useContactProfile(webId);
  const nameContent = isLoading ? translate("sharePanel.loading") : displayName;

  return (
    <share-panel-row>
      <Avatar src={avatarUrl} alt={displayName} initial={initial} size="sm" isLoading={isLoading} />
      <share-panel-name>
        <span className="share-panel__name-text">{nameContent}</span>
        <span className="share-panel__mode">{translate("sharePanel.accessMode")}</span>
      </share-panel-name>
      <button
        className="btn btn--delete btn--small share-panel__revoke"
        onClick={onRevoke}
        disabled={disabled}
      >
        {translate("sharePanel.revoke")}
      </button>
    </share-panel-row>
  );
};

/**
 * Row for selecting a contact to grant access to.
 *
 * @internal
 */
const ContactPickerRow: FunctionComponent<{ webId: string; onGrant: () => void; disabled: boolean }> = ({
  webId,
  onGrant,
  disabled,
}) => {
  const [translate] = useTranslation();
  const { 
    displayName, 
    avatarUrl, 
    initial, 
    isLoading 
  } = useContactProfile(webId);
  const nameContent = isLoading ? translate("sharePanel.loading") : displayName;

  return (
    <share-panel-row className="share-panel__row--available">
      <span className="share-panel__avatar--pending-wrap">
        <Avatar src={avatarUrl} alt={displayName} initial={initial} size="sm" isLoading={isLoading} />
      </span>
      <span className="share-panel__name-text--pending">{nameContent}</span>
      <button
        className="btn btn--ghost btn--small"
        onClick={onGrant}
        disabled={disabled}
      >
        {translate("sharePanel.grant")}
      </button>
    </share-panel-row>
  );
};

/**
 * Props for the SharePanel component.
 */
type SharePanelProps = {
  containerUri: string;
  catalogUri: string;
  appContainerUri: string;
  contacts: string[];
  sharedEntry: SharedEntry;
  /** The owner's storage root; only a file or folder below it is shared. */
  storageRootUri: string | null | undefined;
  /**
   * The catalog row the item is listed with, if any. A file row's
   * container is shared only when it holds that one file.
   */
  catalogRow?: { uri: string; accessURL?: string };
  /** True when the item is presented as a folder; without a row it may then be shared as a whole. */
  isFolder?: boolean;
};

/**
 * Panel for granting and revoking file access to contacts.
 * Manages ACLs and per-contact shared catalog entries. For an item that
 * is no file or folder of the owner (see `catalogRowTarget`), it only
 * says why it cannot be shared. For an item whose file row names a
 * container that holds more than that file, it says why it cannot be
 * shared with anyone more, offers no contact, and still lists who can
 * read it, with Revoke.
 *
 * @public
 */
export const SharePanel: FunctionComponent<SharePanelProps> = ({
  containerUri,
  catalogUri,
  appContainerUri,
  contacts,
  sharedEntry,
  storageRootUri,
  catalogRow,
  isFolder,
}) => {
  const [translate] = useTranslation();
  const { session } = useSolidAuth();
  const ownerWebId = session.webId ?? "";

  const { refusal, shareRefusal, grantees, hasOtherRules, loading, error, isSaving, loadAcl, grant, revoke } = useAclManager(
    containerUri,
    catalogUri,
    appContainerUri,
    ownerWebId,
    sharedEntry,
    storageRootUri,
    catalogRow,
    isFolder,
  );

  useEffect(() => {
    loadAcl();
  }, [loadAcl]);

  const displayError = error?.includes("No ACL link header") ? translate("sharePanel.notSupported") : error;
  const availableContacts = contacts.filter(
    (contactWebId) => contactWebId !== ownerWebId && !grantees.includes(contactWebId)
  );
  const otherContacts = contacts.filter((contactWebId) => contactWebId !== ownerWebId);
  const hasNoOtherContacts = otherContacts.length === 0;
  const allContactsHaveAccess = availableContacts.length === 0 && !hasNoOtherContacts;
  const validGrantees = grantees.filter(Boolean);
  const validAvailableContacts = availableContacts.filter(Boolean);
  const hasAvailableContacts = validAvailableContacts.length > 0;
  const isReady = !loading && !displayError;
  const hasNoGrantees = validGrantees.length === 0;

  if (!ownerWebId) return null;

  if (refusal) {
    return (
      <share-panel>
        <p className="share-panel__heading">{translate("sharePanel.access")}</p>
        <p className="share-panel__error" role="alert">
          {translate("catalogRowTarget.shareRefused", { reason: translate(`catalogRowTarget.${refusal}`) })}
        </p>
      </share-panel>
    );
  }

  return (
    <share-panel>
      <p className="share-panel__heading">{translate("sharePanel.access")}</p>

      {loading && (
        <share-panel-loading>
          <div className="spinner spinner--xs" />
          {translate("sharePanel.loadingAccessList")}
        </share-panel-loading>
      )}

      {displayError && (
        <p className="share-panel__error">{displayError}</p>
      )}

      {isReady && (
        <>
          {hasNoGrantees ? (
            <p className="share-panel__placeholder">
              {translate(hasOtherRules ? "sharePanel.notSharedByApp" : "sharePanel.notShared")}
            </p>
          ) : (
            validGrantees.map((webId) => (
              <GranteeRow
                key={webId}
                webId={webId}
                onRevoke={() => revoke(webId)}
                disabled={isSaving}
              />
            ))
          )}

          {hasOtherRules && (
            <p className="share-panel__placeholder" role="note">
              {translate("sharePanel.otherAccessRules")}
            </p>
          )}

          {shareRefusal && (
            <p className="share-panel__error" role="alert">
              {translate("catalogRowTarget.shareLimited", { reason: translate(`catalogRowTarget.${shareRefusal}`) })}
            </p>
          )}

          {!shareRefusal && hasAvailableContacts && (
            <>
              <p className="share-panel__subheading">{translate("sharePanel.shareWith")}</p>
              {validAvailableContacts.map((webId) => (
                <ContactPickerRow
                  key={webId}
                  webId={webId}
                  onGrant={() => grant(webId)}
                  disabled={isSaving}
                />
              ))}
            </>
          )}

          {!shareRefusal && hasNoOtherContacts && (
            <p className="share-panel__placeholder">
              {translate("sharePanel.addContacts")}
            </p>
          )}
          {!shareRefusal && allContactsHaveAccess && (
            <p className="share-panel__placeholder">
              {translate("sharePanel.allHaveAccess")}
            </p>
          )}
        </>
      )}
    </share-panel>
  );
};
