import { Cpu } from "lucide-react";
import { SelfvoiceStatusLine, useSelfvoice } from "@/components/settings/selfvoice";
import { SelfvoiceTest } from "@/components/settings/selfvoice-test";
import { useSettings } from "@/components/settings/settings-ui";
import { Switch } from "@/components/ui/switch";

/**
 * First-run setup (§14): optional Selfvoice for dictation. It ships with CodeFactory, so turning
 * it on only picks the engine; nothing is downloaded and nothing here blocks finishing setup.
 */
export function SelfvoiceCard({ recommended }: { recommended: boolean }) {
  const { settings, update } = useSettings();
  const selfvoice = useSelfvoice();
  const dictation = settings.voice.dictation;
  const using = dictation.engine === "local";
  const supported = selfvoice.data?.supported ?? true;
  return (
    <div className="px-4 py-3.5" data-testid="selfvoice-card">
      <div className="flex items-center gap-3">
        <Cpu className="size-4 text-muted-foreground" />
        <div className="flex-1">
          <div className="text-[13.5px] font-medium">Use Selfvoice for dictation</div>
          <div className="text-2xs text-muted-foreground">
            {!supported
              ? (selfvoice.data?.unsupportedReason ?? "Not available on this machine.")
              : recommended
                ? "Recommended here: this browser has no speech recognition. English, offline, built in."
                : "Optional. Private and offline: English dictation on this machine, in any browser."}
          </div>
        </div>
        <Switch
          aria-label="Use Selfvoice for dictation"
          checked={using}
          disabled={!supported}
          onCheckedChange={(on) =>
            update({ voice: { dictation: { engine: on ? "local" : "browser" } } })
          }
        />
      </div>
      {using && (
        <div className="mt-3 flex flex-col gap-3 pl-7">
          <SelfvoiceStatusLine status={selfvoice.data} />
          <SelfvoiceTest disabled={!supported} language={dictation.language} />
        </div>
      )}
    </div>
  );
}
