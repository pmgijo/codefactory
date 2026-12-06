import {
  StorageCleanupOptions,
  type StorageCleanupOptionsInit,
  StorageCleanupPreview,
  StorageCleanupResult,
  StorageStatus,
} from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * Settings › Storage (`docs/storage.md`): the database's size by part, what a cleanup would
 * remove, and the cleanup itself. The daily cleanup is a setting (`settings.storage`).
 */
export interface StorageApi {
  status(): Promise<StorageStatus>;
  preview(options: StorageCleanupOptionsInit): Promise<StorageCleanupPreview>;
  cleanup(options: StorageCleanupOptionsInit): Promise<StorageCleanupResult>;
}

export function httpStorageApi(http: Fetcher): StorageApi {
  const { get, post } = http;
  return {
    status: () => get("/storage", (v) => StorageStatus.parse(v)),
    preview: (options) =>
      post("/storage/preview", StorageCleanupOptions.parse(options), (v) =>
        StorageCleanupPreview.parse(v),
      ),
    cleanup: (options) =>
      post("/storage/cleanup", StorageCleanupOptions.parse(options), (v) =>
        StorageCleanupResult.parse(v),
      ),
  };
}
