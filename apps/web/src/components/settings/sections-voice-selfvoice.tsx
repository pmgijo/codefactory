import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { SELFVOICE_KEY, SelfvoiceStatusLine, useSelfvoice } from "./selfvoice";
import { SelfvoiceTest } from "./selfvoice-test";
import { SettingRow, useSettings } from "./settings-ui";

/** Settings › Voice rows for Selfvoice (§11.3): what it is, whether it is ready, a test, and unload. */
export function SelfvoiceRows() {
  const { settings } = useSettings();
  const selfvoice = useSelfvoice();
  const client = useClient();
  const queryClient = useQueryClient();
  const [unloading, setUnloading] = useState(false);
  const unload = async () => {
    setUnloading(true);
    try {
      queryClient.setQueryData(SELFVOICE_KEY, await client.voice.selfvoiceUnload());
    } finally {
      setUnloading(false);
    }
  };
  return (
    <>
      <SettingRow
        label="Selfvoice"
        help={
          selfvoice.error
            ? `Couldn't read Selfvoice: ${selfvoice.error.message}`
            : "English speech recognition that comes with CodeFactory. Nothing to download; it runs on this machine."
        }
        stacked
      >
        <SelfvoiceStatusLine status={selfvoice.data} />
      </SettingRow>
      <SettingRow label="Try it" help="Say a sentence after pressing Test." stacked>
        <SelfvoiceTest
          disabled={!selfvoice.data?.supported}
          language={settings.voice.dictation.language}
        />
      </SettingRow>
      <SettingRow
        label="Model"
        help={
          selfvoice.data?.loaded
            ? "Loaded in memory, so dictation starts at once. Unloading frees the memory; the next dictation loads it again."
            : "Not loaded. The next dictation loads it."
        }
      >
        <Button
          size="sm"
          variant="outline"
          disabled={!selfvoice.data?.loaded || unloading}
          onClick={() => void unload()}
        >
          Unload model
        </Button>
      </SettingRow>
    </>
  );
}
