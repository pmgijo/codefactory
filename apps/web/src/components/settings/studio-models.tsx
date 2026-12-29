import {
  type ProviderInfo,
  type Settings,
  STUDIO_AUTO_JUDGEMENT,
  type StudioModelKind,
  UTILITY_DEFAULT_MODEL,
} from "@codefactory/contracts";
import { PickerFooterChoice } from "@/components/composer/model-picker/footer";
import { ModelPicker } from "@/components/composer/model-picker/model-picker";
import { useSnapshotData } from "@/lib/queries";
import { SettingRow, SettingsSection, useSettings } from "./settings-ui";

const KINDS: { kind: StudioModelKind; label: string; help: string }[] = [
  {
    kind: "judgement",
    label: "Judgement",
    help: "The vision, the map of what exists, and which gaps matter. Few steps, and everything after builds on them, so a stronger model is worth it.",
  },
  {
    kind: "checking",
    label: "Reading and checking",
    help: "Reading the code, checking each gap against it, and writing the stories. Hundreds of small calls in a run, so a bigger model here costs many times more.",
  },
];

/** What Auto runs for a kind of step, as the installed agents stand. */
export function autoModel(
  kind: StudioModelKind,
  utility: Settings["utilityModel"],
  providers: ProviderInfo[],
): string {
  const named = (choices: Readonly<Record<string, string>>) => {
    for (const [id, model] of Object.entries(choices)) {
      const provider = providers.find((p) => p.id === id);
      if (provider) return provider.models.find((m) => m.id === model)?.label ?? model;
    }
  };
  const judgement = kind === "judgement" ? named(STUDIO_AUTO_JUDGEMENT) : undefined;
  if (judgement) return judgement;
  const { provider, model } = utility;
  return (
    named(provider === "auto" ? UTILITY_DEFAULT_MODEL : model ? { [provider]: model } : {}) ??
    "utility model"
  );
}

/** The models of Product Studio's steps, for every project. */
export function StudioModelSettings() {
  const { settings, update } = useSettings();
  const providers = useSnapshotData((s) => s.runner.providers, []);
  return (
    <SettingsSection
      title="Product Studio models"
      description="Which model runs Studio's steps, in every project. A run already going uses a new choice from its next step."
    >
      {KINDS.map(({ kind, label, help }) => {
        const current = settings.studioModels[kind];
        const auto = current.provider === "auto";
        const runs = autoModel(kind, settings.utilityModel, providers);
        return (
          <SettingRow key={kind} label={label} help={help}>
            <div className="rounded-lg border border-border px-1 py-0.5">
              <ModelPicker
                providers={providers}
                align="end"
                effort={false}
                placeholder={`Auto: ${runs}`}
                value={
                  auto ? null : { provider: current.provider, model: current.model, effort: null }
                }
                onChange={(next) =>
                  update({
                    studioModels: { [kind]: { provider: next.provider, model: next.model } },
                  })
                }
                footer={(close) => (
                  <PickerFooterChoice
                    active={auto}
                    onClick={() => {
                      update({ studioModels: { [kind]: { provider: "auto", model: null } } });
                      close();
                    }}
                  >
                    Auto (recommended): {runs}
                  </PickerFooterChoice>
                )}
              />
            </div>
          </SettingRow>
        );
      })}
    </SettingsSection>
  );
}
