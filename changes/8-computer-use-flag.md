section: added

- API: `ProviderCapabilities` gains an optional `computerUse` flag (§12.2 computer-use tooling: `browser_mouse`, `browser_select`, `browser_upload`), so the UI and orchestration can read per-provider support instead of branching on provider id. Absent counts as false.