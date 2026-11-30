import type { ModelTier, ProviderInfo, TierModel } from "@codefactory/contracts";
import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import { useSnapshotData } from "@/lib/queries";
import { AgentPicker } from "./agents-tuning";

/** What people call each tier. */
export const TIER_LABEL: Record<ModelTier, string> = {
  strong: "Strong",
  mid: "Mid",
  small: "Small",
};

/** The steps that run on each tier (§15.4), in plain words. */
export const TIER_STEPS: Record<ModelTier, string> = {
  strong: "Used for analysis, review and Accept.",
  mid: "Used for a feature's implementation.",
  small: "Used for a bug fix or a docs change.",
};

/**
 * One tier: its provider and model, or "Not set" (the default). `unset` says where its steps run
 * while it is unset, which is where they ran before tiers. Choosing "Not set" sends null.
 */
export function TierRow({
  tier,
  value,
  unset,
  steps = TIER_STEPS[tier],
  disabled,
  onChange,
}: {
  tier: ModelTier;
  value: TierModel | null;
  /** Where its steps run while unset, e.g. "the builder's model". */
  unset: string;
  steps?: string;
  disabled: boolean;
  onChange: (next: TierModel | null) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5" data-testid={`tier-${tier}`}>
      <div>
        <p className="text-[13px] font-medium">{TIER_LABEL[tier]}</p>
        <p className="text-3xs text-muted-foreground">
          {steps}
          {!value && ` Not set: ${unset}, as without tiers.`}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <AgentPicker
          id={id}
          label={`${TIER_LABEL[tier]} tier`}
          provider={value?.provider ?? ""}
          model={value?.model ?? null}
          autoValue=""
          autoLabel="Not set"
          meanwhile="its steps start on another available provider"
          disabled={disabled}
          onChange={(provider, model) => onChange(provider ? { provider, model } : null)}
        />
      </div>
    </div>
  );
}

/** The switch that leaves every tier unused, whatever is set. */
export function TiersSwitch({
  checked,
  offHelp,
  onChange,
}: {
  checked: boolean;
  /** What happens while it is off. */
  offHelp: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-2.5 text-xs">
      <Switch
        checked={checked}
        aria-label="Use models per step"
        onCheckedChange={onChange}
        className="mt-0.5"
      />
      <span>
        Use models per step
        <span className="block text-3xs text-muted-foreground">
          {checked
            ? "A step whose tier is set runs on that tier's model. Every tier is unset until you choose one."
            : offHelp}
        </span>
      </span>
    </div>
  );
}

/** The display names of the providers that can change a running session's model. */
export function liveModelProviders(providers: readonly ProviderInfo[]): string[] {
  return providers.filter((p) => p.capabilities.liveModel).map((p) => p.displayName);
}

/**
 * What a switch of model costs, and which providers make one: read from
 * `ProviderCapabilities.liveModel`, never from a provider id.
 */
export function TierSwitchNote() {
  const providers = useSnapshotData((s) => s.runner.providers, []);
  const live = liveModelProviders(providers);
  return (
    <p className="text-3xs leading-relaxed text-muted-foreground" data-testid="tier-cache-note">
      Switching a running session to another tier's model can cost the provider's prompt cache: the
      next turn reads the conversation again at the new model's full price.{" "}
      {live.length > 0
        ? `Only providers that can change a running session's model switch (${live.join(", ")}); on the others a session keeps its model.`
        : "None of the connected providers can change a running session's model, so a session keeps its model."}
    </p>
  );
}
