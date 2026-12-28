/**
 * @packageDocumentation
 * Core Solid resource types used across the app.
 */

import type { SolidContainer, SolidLeaf } from "@ldo/connected-solid";

export type FetchFn = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

export interface LoadableResource {
  isLoading: () => boolean;
  isUnfetched: () => boolean;
  isFetched: () => boolean;
}

export interface ReadableResource {
  isReading: () => boolean;
}

export interface BinaryResource {
  isBinary: () => boolean;
  getBlob: () => Blob;
}

export interface DeletableResource {
  delete: () => Promise<void>;
}

export interface ReloadableResource {
  reload: () => Promise<void>;
}

export interface ProfileFields {
  name: string;
  imgUrl: string;
}

export type { SolidContainer, SolidLeaf };
