/**
 * Advice to unset CodeFactory's internal `CODEFACTORY_*` variables before running tests (#422). Agent
 * sessions don't inherit them (#191, #210; `packages/providers/test/agent-env.test.ts` keeps it
 * so), and checking for them stalled agents on an approval in the dark factory.
 */
export const UNSET_ADVICE =
  /\b(unset|clear|remove|delete|strip)\b[^.\n]{0,80}CODEFACTORY_|env\s+-u\s+CODEFACTORY_|Remove-Item\s+Env:\\?CODEFACTORY/i;
