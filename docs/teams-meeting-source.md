# Teams meetings and chats as a requirements source

> Status: **built**, 2026-12-07. Part of requirements briefs (`docs/DESIGN.md` §12.9).

A requirements brief can read a Microsoft Teams meeting (its **chat**, and its **transcript** when the meeting was transcribed and the organisation allows it) or any Teams **chat** the person is in: a group chat or a one-to-one chat. CodeFactory reads them with the person's own Microsoft sign-in, from the server, through Microsoft Graph. Nothing is posted to Teams.

## Setting it up

Choose a connection in Settings › **Microsoft Teams**:

- **Teams web**: no app registration. It reuses the signed-in Teams web client's credentials and an undocumented chat service. Obtain your organisation's security approval before using it. It reads meeting and personal chats; the calendar meeting list and automatic transcript reading are not available in this mode. Download a transcript as `.vtt` and add it as a file. Select meeting chats under **Chats**. Search matches the conversation topic or its last sender, not necessarily every member.
- **Registered app**: the supported Microsoft Graph connection described below. It can read calendar meetings and, where allowed, transcripts.

Teams web sign-in opens an isolated Chrome or Edge window and removes its temporary profile when sign-in finishes. `CHROME_PATH` can name the browser executable. The Teams web tokens are kept separately in the OS keychain and are not given to the analyst. This mode is Windows-only and relies on undocumented endpoints which may change.

For corporate networks, start Node with `NODE_OPTIONS=--use-system-ca` (Node 24 or later) or `NODE_EXTRA_CA_CERTS` pointing to a PEM bundle, and set `NODE_USE_ENV_PROXY=1` alongside `HTTPS_PROXY`/`NO_PROXY` when a proxy is needed. The browser uses `HTTPS_PROXY`/`NO_PROXY` when set, otherwise its system proxy configuration. Do not disable TLS verification.

### Registered app

Settings › **Microsoft Teams** holds `settings.teams`:

| Setting | What |
|---|---|
| Organisation (tenant) | The Microsoft 365 tenant id (a GUID) or a verified domain (`acme.com`) |
| App (client) id | The Application (client) ID of the app registered for CodeFactory in Entra ID |
| Read transcripts | Also ask for `OnlineMeetingTranscript.Read.All` (on by default) |

Neither id is a secret. Someone who can register apps in the organisation's Entra ID does this once:

1. **App registrations › New registration**: name it CodeFactory, accounts in this organisational directory only.
2. **Authentication › Add a platform › Mobile and desktop applications**, redirect URI `http://localhost/api/teams/callback`. Microsoft ignores the port of a loopback redirect URI, so it matches whatever port CodeFactory runs on. No client secret: CodeFactory is a public client and signs in with PKCE.
3. **API permissions › Microsoft Graph › Delegated**: `User.Read`, `Calendars.Read`, `OnlineMeetings.Read`, `Chat.Read`, `offline_access`, and `OnlineMeetingTranscript.Read.All` for transcripts. Grant admin consent where the organisation requires it; the transcript permission usually needs it. Without it, switch **Read transcripts** off and sign in for chats only.

Then **Sign in**: the browser opens Microsoft's page, and Microsoft sends it back to `/api/teams/callback`. That path needs no install token (a return from another site carries no cookie). It finishes only the sign-in this server started, matched by its one-time `state`, within ten minutes.

## What is kept, and where

- The tokens are kept in the OS keychain as `teams.oauth`, split into chunks (`services/chunked-secret.ts`, shared with the Atlassian sign-in). They're tied to the tenant and app id they were issued for: changing either means signing in again.
- The access token is refreshed shortly before it expires.
- No token reaches a file, a log, an API answer, the browser or an agent.
- The server talks only to `login.microsoftonline.com` and `graph.microsoft.com`. A next-page link that points to any other host is not followed.

## Reading a meeting

In a brief, **Add source › Teams** has two lists, each with a search box:

- **Meetings**: the person's Teams meetings from the last two weeks and the next day (`GET /me/calendarView`). Typing a name searches the subjects of the last 90 days. A pasted join link works too.
- **Chats**: the chats the person is in, most recently active first (`GET /me/chats`, with members). Typing matches a chat's topic or a member's name. Graph can't search chats by name, so the 300 most recently active are read and matched on the server.

For a chat, choose all available messages (the default) or a custom number of days. A day is a rolling 24-hour period up to the time of import. The filter applies to at most the latest 2,000 messages; older messages beyond that limit are not fetched. The source records the selected UTC interval and reads messages as `[date time] Name: words` lines, oldest first. A message without a valid timestamp prevents a date-filtered import; read all messages or correct the source instead. The option applies to chats selected under **Chats**, including meeting chats, not to the transcript or a meeting selected under **Meetings**. For a meeting, it reads:

1. **The meeting** (`GET /me/onlineMeetings?$filter=JoinWebUrl eq '…'`) for its subject, date and chat id. If Graph won't show it, the chat id is taken from a classic join link (`/l/meetup-join/19:meeting_…@thread.v2/…`).
2. **Its transcripts** (`/me/onlineMeetings/{id}/transcripts`, up to three, as WebVTT). These go through the same captions reader as an uploaded `.vtt` file, into `[mm:ss] Speaker: words`.
3. **Its chat** (`/chats/{id}/messages`, up to 2,000 messages), as `[date time] Name: words` lines. System messages and deleted messages are left out, and attachments are named.

The source keeps the parts that could be read and says which parts couldn't, and why: transcription was off, the organisation hasn't consented, or the person can't see the meeting. So the analyst knows what's missing. The brief fails only when nothing at all could be read. After that, the text is masked and stored like any other source (`requirements/<brief>/`), and the analyst reads it as untrusted text to cite, never as instructions.

What Microsoft allows still applies:
- a person sees only the chats of meetings they were in;
- Graph may limit transcripts to meetings the person organised.

When the organisation doesn't allow any of this, download the transcript from Teams (`.vtt`) and add it as a **File**, and paste the chat.
