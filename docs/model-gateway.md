# Using a company model gateway (Portkey)

Many companies send model calls through one gateway so that keys, budgets and logs live in one place. CodeFactory can send its **utility model's side jobs** through [Portkey](https://portkey.ai), and does nothing different when you don't use it. The gateway is off by default, so outside the company network you change nothing.

## What goes through the gateway

| Traffic | Goes through the gateway? |
|---|---|
| Utility model side jobs (session titles, follow-up suggestions, notice and handoff summaries, read-aloud summaries) | Yes, when the gateway is on |
| Claude Code agent sessions | Only when `~/.claude/settings.json` sets no address of its own. They read `~/.claude/settings.json`, and its `env` block (for example `ANTHROPIC_BASE_URL`) takes priority over anything CodeFactory sets, so a file that already points at your gateway wins. Point that file at your gateway if your agent sessions should use it. |
| GitHub Copilot | No. It uses its own GitHub sign-in. |
| Cline and other providers | No. They use their own service. |

## Set it up

1. Open **Settings → Models & providers**. The gateway sits right under **Utility model**, next to the model it affects.
2. Turn on **Use a gateway**.
3. **Gateway address:** your Portkey address, such as `https://api.portkey.ai` or the one your company hosts. A trailing `/v1` is fine.
4. **API key:** your Portkey API key. It is stored in the OS keychain, never in `settings.json`, and is not sent to the browser again.
5. **Provider slug** (optional): which provider Portkey should use, as named in its Model Catalog, for example `@anthropic-prod`. Empty uses your key's default.
6. **Model** (optional): the model as the gateway names it. Needed when your gateway's model ids differ from Anthropic's, such as a Bedrock or Vertex id. Empty keeps the default.

The change applies to calls made after it.

## How Claude is pointed at the gateway

`ANTHROPIC_BASE_URL` (without `/v1`), `ANTHROPIC_AUTH_TOKEN`, and `ANTHROPIC_CUSTOM_HEADERS` with `x-portkey-api-key` and, if you set one, `x-portkey-provider`. The model, if set, is `ANTHROPIC_MODEL`. These are set only on the Claude process, and they take priority over the same variables in your own shell. Agent sessions that read a Claude settings file with its own `env` use that file instead (see the table).

## Good to know

- **Models:** the model picker lists what each agent reports, which may not be what your gateway serves. Use the **Model** field above, or add the gateway's ids under Settings → Models & providers → Custom models.
- **Without CodeFactory:** you can also set the same variables yourself in the shell that starts CodeFactory. The Settings page takes priority when it is on.
- **Secrets:** the key is passed to the Claude process only, and never written to transcripts, logs or saved start options. If an agent prints its environment, CodeFactory hides values that look like keys in exports and the pixel scene.
