/**
 * @packageDocumentation
 * Discovers the user's Pod storage root and app container.
 */

import { useEffect, useRef, useState, useCallback } from "react";
import { useLdo, useSolidAuth } from "@ldo/solid-react";
import { useTranslation } from "react-i18next";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { useProfileDocument } from "@/shared/hooks/useProfileDocument";
import { profileStorageRoot } from "@/infrastructure/solid/profileFacts";
import { isLoadable, isReloadable } from "@/infrastructure/solid/resourceGuards";
import { getAppContainerUri } from "@/infrastructure/solid/sharedCatalog";
import { discoverStorageRoot } from "@/infrastructure/solid/storageDiscovery";
import type { SolidContainer, SolidContainerUri } from "@ldo/connected-solid";

interface UsePodDiscoveryReturn {
  appContainerUri: SolidContainerUri | undefined;
  storageRootUri: string | undefined;
  noStorageDetected: boolean;
  handleRetryStorage: () => Promise<void>;
  initialCurrentUri: SolidContainerUri | undefined;
  initialBreadcrumbLabel: string;
}

/**
 * Finds pim:storage in the user's profile and prepares navigation defaults.
 *
 * @remarks
 * The storage root decides where the app reads and writes, so it is taken
 * only from the user's own profile document or, when that names none,
 * from the server's own answer on the way up from the WebID. A
 * `pim:storage` that another loaded document states about the user is
 * never used.
 *
 * @param storageRetryDelayMs - Delay before retrying if storage not found
 *
 * @public
 */
export function usePodDiscovery(storageRetryDelayMs: number): UsePodDiscoveryReturn {
  const [translate] = useTranslation();
  const { session, fetch: solidFetch } = useSolidAuth();
  const profile = useProfileFacts(session.webId);
  const webIdResource = useProfileDocument(session.webId);
  const { getResource } = useLdo();
  const initialized = useRef(false);
  const discoveryStarted = useRef(false);
  const mounted = useRef(true);
  const [appContainerUri, setAppContainerUri] = useState<SolidContainerUri>();
  const [storageRootUri, setStorageRootUri] = useState<string | undefined>();
  const [noStorageDetected, setNoStorageDetected] = useState(false);
  const [initialCurrentUri, setInitialCurrentUri] = useState<SolidContainerUri>();
  const [initialBreadcrumbLabel, setInitialBreadcrumbLabel] = useState("");

  const applyStorageRoot = useCallback(
    (storageRoot: SolidContainerUri) => {
      const appUri = getAppContainerUri(storageRoot) as SolidContainerUri;

      setNoStorageDetected(false);
      setInitialCurrentUri(storageRoot);
      setAppContainerUri(appUri);
      setStorageRootUri(storageRoot);
      setInitialBreadcrumbLabel(translate("fileExplorer.myPod"));
      initialized.current = true;

      void (async () => {
        const appContainerRes = getResource(appUri);
        if ("createIfAbsent" in appContainerRes) {
          await (appContainerRes as SolidContainer).createIfAbsent();
        }
      })();
    },
    [getResource, translate]
  );

  useEffect(() => {
    if (initialized.current) return;

    const storageRootId = profileStorageRoot(profile);
    if (storageRootId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      applyStorageRoot(storageRootId as SolidContainerUri);
      return;
    }

    if (!(isLoadable(webIdResource) && !webIdResource.isLoading())) return;
    const webId = session.webId;
    if (!webId || discoveryStarted.current) return;

    // Only start discovery once we know the WebID is valid and won't change.
    discoveryStarted.current = true;
    void (async () => {
      const discoveredUri = await discoverStorageRoot(webId, solidFetch);
      if (!mounted.current) return;
      if (discoveredUri) {
        applyStorageRoot(discoveredUri as SolidContainerUri);
      } else {
        setNoStorageDetected(true);
      }
    })();
  }, [profile, webIdResource, session.webId, solidFetch, applyStorageRoot]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const handleRetryStorage = useCallback(async () => {
    if (!isReloadable(webIdResource)) return;
    setNoStorageDetected(false);
    initialized.current = false;
    discoveryStarted.current = false;
    await webIdResource.reload();
  }, [webIdResource]);

  useEffect(() => {
    if (!noStorageDetected) return;
    const timer = setTimeout(handleRetryStorage, storageRetryDelayMs);
    return () => clearTimeout(timer);
  }, [noStorageDetected, handleRetryStorage, storageRetryDelayMs]);

  return {
    appContainerUri,
    storageRootUri,
    noStorageDetected,
    handleRetryStorage,
    initialCurrentUri,
    initialBreadcrumbLabel,
  };
}
