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

/** The runner restart and its confirmation, shared by Settings and the top bar's status dot. */
export function useRunnerRestart() {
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
  return {
    /** A restart can be asked for only while the runner is connected. */
    canRestart: state === "connected" && !restart.isPending,
    confirming,
    setConfirming,
    restart: () => restart.mutate(),
  };
}

/** The "Restart the local runner?" confirmation: a restart interrupts turns and closes terminals. */
export function RunnerRestartDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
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
          <AlertDialogAction onClick={onConfirm}>Restart runner</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RunnerRestart() {
  const { canRestart, confirming, setConfirming, restart } = useRunnerRestart();
  return (
    <SettingsSection title="Runner">
      <SettingRow
        label="Restart local runner"
        help="Restarts the process that runs local agent sessions, terminals and the browser."
      >
        <Button
          variant="outline"
          size="sm"
          disabled={!canRestart}
          onClick={() => setConfirming(true)}
        >
          Restart runner
        </Button>
      </SettingRow>
      <RunnerRestartDialog open={confirming} onOpenChange={setConfirming} onConfirm={restart} />
    </SettingsSection>
  );
}
