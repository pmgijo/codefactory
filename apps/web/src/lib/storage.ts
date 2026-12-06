import type { StorageCleanupOptionsInit } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useClient } from "./api";
import { formatBytes } from "./format";

/** Settings › Storage in the UI (`docs/storage.md`). */

const statusKey = ["storage", "status"] as const;

/** The database's size by part, the last cleanup and the backup copies. */
export function useStorageStatus() {
  const client = useClient();
  return useQuery({
    queryKey: statusKey,
    queryFn: () => client.storage.status(),
    refetchOnWindowFocus: false,
  });
}

/** What a cleanup with these options would remove. */
export function useStoragePreview(options: StorageCleanupOptionsInit) {
  const client = useClient();
  return useQuery({
    queryKey: ["storage", "preview", options],
    queryFn: () => client.storage.preview(options),
    refetchOnWindowFocus: false,
  });
}

/** Run a cleanup now. */
export function useStorageCleanup() {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (options: StorageCleanupOptionsInit) => client.storage.cleanup(options),
    onSuccess: (result) => {
      toast.success("Cleaned up", {
        description: `The database went from ${formatBytes(result.sizeBefore)} to ${formatBytes(result.sizeAfter)}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["storage"] });
    },
    onError: (error) => toast.error("Couldn't clean up", { description: error.message }),
  });
}
