import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { useSnapshotData } from "@/lib/queries";
import { SettingRow, SettingsSection } from "./settings-ui";

export function RunnerRestart() {
  const client = useClient();
  const [confirming, setConfirming] = useState(false);
  const state = useSnapshotData((snapshot) => snapshot.runner.state, "disabled");
  const restart = useMutation({
    mutationFn: () => client.restartRunner(),
    onSuccess: () =>
      toast.success("Runner restart requested", {
        description: "The runner will finish or interrupt running turns before restarting.",
      }),
    onError: (error) => toast.error("Couldn't restart the runner", { description: error.message }),
  });
  return (
    <SettingsSection title="Runner">
      <SettingRow
        label="Restart local runner"
        help="Restarts the process that runs local agent sessions, terminals and the browser."
      >
        <Button
          variant="outline"
          size="sm"
          disabled={state !== "connected" || restart.isPending}
          onClick={() => setConfirming(true)}
        >
          Restart runner
        </Button>
      </SettingRow>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restart the local runner?</AlertDialogTitle>
            <AlertDialogDescription>
              Running turns get up to five minutes to finish, then may be interrupted and resumed.
              Local terminals and browser sessions will close. The server stays open.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => restart.mutate()}>Restart runner</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
