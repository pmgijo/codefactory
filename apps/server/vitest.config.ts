import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Server tests never load the real Claude/Codex adapters in the runner they spawn, so no
    // test can reach a live agent or the utility model. Live tests opt in explicitly.
    // Nor the npm registry (update check). The Fake provider streams without its 15 ms delay.
    env: {
      CODEFACTORY_BUILTIN_PROVIDERS: "0",
      CODEFACTORY_UPDATE_CHECK: "0",
      CODEFACTORY_FAKE_DELAY_MS: "0",
    },
    // `CODEFACTORY_TEST_CLOCK=hh:mm` starts the system clock at that time of day (does nothing unset).
    setupFiles: ["./test/support/clock-setup.ts"],
  },
});
