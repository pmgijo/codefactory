/**
 * The two kinds of Product Studio's agent calls, each with a model of its own (`studioModels` in
 * the settings): `judgement` shapes what gets proposed (the vision, the product map, which gaps
 * matter), in a few long calls; `checking` is the bulk (reading code, checking each gap, writing
 * stories), hundreds of narrow calls.
 */
export type StudioModelKind = "judgement" | "checking";

/** The small model a provider's side jobs run on when none is chosen (§7.4), where it is fixed. */
export const UTILITY_DEFAULT_MODEL = { claude: "haiku" } as const;

/**
 * Judgement on Auto: a provider's stronger model, by provider. A provider that isn't here, like
 * checking on Auto, uses the utility model (§7.4).
 */
export const STUDIO_AUTO_JUDGEMENT: Readonly<Record<string, string>> = { claude: "sonnet" };
