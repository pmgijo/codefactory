import { type FactoryTuning, MODEL_TIER_ORDER, type ModelTier } from "@codefactory/contracts";
import { TierRow, TierSwitchNote, TiersSwitch } from "./tier-pickers";

/** The factory's tiers in its tuning (§15.4): every tier, and the switch. */
export type TiersDraft = Pick<FactoryTuning, "tiers" | "tiersEnabled">;

/** Where a factory step runs while its tier is unset: the role's model of today. */
const UNSET: Record<ModelTier, string> = {
  strong: "analysis runs on the builder's model and review on the reviewer's",
  mid: "it runs on the builder's model",
  small: "a docs change runs on the docs builder's model and a bug fix on the builder's",
};

/**
 * Models per step for the factory: Strong, Mid and Small, each a provider and model or Not set
 * (the default). Listed strongest first, as people read them. A tier left unset keeps the step
 * on the role's model above, so a factory that sets nothing runs as it did.
 */
export function TiersTuning({
  value,
  onChange,
}: {
  value: TiersDraft;
  onChange: (next: TiersDraft) => void;
}) {
  const off = !value.tiersEnabled;
  return (
    <div className="space-y-3 border-t border-border pt-4" data-testid="tiers-tuning">
      <div>
        <p className="text-[13px] font-medium">Models per step</p>
        <p className="text-3xs text-muted-foreground">
          Run each step on a model that fits it: a strong model where judgement matters, cheaper
          ones for the bulk of the code. A tier you leave unset keeps its steps on the agents'
          models above.
        </p>
        <p className="text-3xs text-muted-foreground">
          A builder whose gates still fail at the round cap runs one more round on the next tier up
          that is set, before its item stops.
        </p>
      </div>
      <TiersSwitch
        checked={value.tiersEnabled}
        offHelp="Off: every step runs on the agents' models above, whatever is set here."
        onChange={(tiersEnabled) => onChange({ ...value, tiersEnabled })}
      />
      {[...MODEL_TIER_ORDER].reverse().map((tier) => (
        <TierRow
          key={tier}
          tier={tier}
          value={value.tiers[tier]}
          unset={UNSET[tier]}
          disabled={off}
          onChange={(next) => onChange({ ...value, tiers: { ...value.tiers, [tier]: next } })}
        />
      ))}
      <TierSwitchNote />
    </div>
  );
}
