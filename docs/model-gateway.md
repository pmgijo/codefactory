# Using a company model gateway (Portkey)

Many companies send every model call through one gateway so that keys, budgets and logs live in one place. CodeFactory can send the model calls of **Claude Code** and **GitHub Copilot** through [Portkey](https://portkey.ai), and does nothing different when you don't use it. The gateway is off by default, so outside the company network you change nothing.

## Set it up

1. Open **Settings → Providers → Model gateway**.
2. Turn on **Use a gateway**.
3. **Gateway address:** your Portkey address, such as `https://api.portkey.ai` or the one your company hosts. A trailing `/v1` is fine.
4. **API key:** your Portkey API key. It is stored in the OS keychain, never in `settings.json`, and is not sent to the browser again.
5. **Provider slug** (optional): which provider Portkey should use, as named in its Model Catalog, for example `@anthropic-prod`. Empty uses your key's default.
6. **Model** (optional): the model as the gateway names it. Needed when your gateway's model ids differ from the agent's own, such as a Bedrock or Vertex id for Claude. Empty keeps each agent's default.

Settings lists which agents go through the gateway and which always use their own service. The change applies to sessions started after it; a session that is already running keeps what it started with.

## What each agent gets

| Agent | How it is pointed at the gateway |
|---|---|
| Claude Code | `ANTHROPIC_BASE_URL` (without `/v1`), `ANTHROPIC_AUTH_TOKEN`, and `ANTHROPIC_CUSTOM_HEADERS` with `x-portkey-api-key` and, if you set one, `x-portkey-provider`. The model, if set, is `ANTHROPIC_MODEL`. |
| GitHub Copilot | Its bring-your-own-key mode: `COPILOT_PROVIDER_BASE_URL` (with `/v1`), `COPILOT_PROVIDER_API_KEY`, and `COPILOT_MODEL`. Portkey picks the provider from the model's slug, so with a provider slug and a model CodeFactory sends `@slug/model`. GitHub sign-in isn't needed in this mode. |

These variables are set only on the agent's own process, and they take priority over the same variables in your own environment. The side jobs that use Claude (titles, follow-up suggestions, read-aloud summaries) go through the gateway too.

## Good to know

- **Sign-in checks:** Setup still checks the agent's own login (`claude auth status`, Copilot's saved user). With a gateway you may not be signed in to either, so a "not signed in" row there doesn't stop a gateway session, but CodeFactory may keep new work off that agent until it is signed in. If that gets in the way, tell us.
- **Models:** the model picker lists what each agent reports, which may not be what your gateway serves. Use the **Model** field above, or add the gateway's ids under Settings → Providers → Custom models.
- **Not covered:** Cline and other providers are not sent through the gateway. Settings says so.
- **Without CodeFactory:** you can also set the same variables yourself in the shell that starts CodeFactory. The Settings page takes priority when it is on.
- **Secrets:** the key is passed to the agent's process only, and never written to transcripts, logs or the session's saved start options. If an agent prints its environment, CodeFactory hides values that look like keys in exports and the pixel scene.
