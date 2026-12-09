import { TEAMS_CALLBACK_PATH, TeamsClientId, TeamsTenant } from "@codefactory/contracts";
import { CircleCheck, CircleDashed, LogIn, LogOut, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Segmented,
  SettingRow,
  SettingsSection,
  useSettings,
} from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useTeamsSignIn, useTeamsStatus } from "@/lib/teams";

/** A text setting checked and saved when you leave the field. */
function IdField({
  label,
  value,
  placeholder,
  check,
  save,
}: {
  label: string;
  value: string;
  placeholder: string;
  check: (value: string) => string | null;
  save: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="space-y-1">
      <Input
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className="h-8 w-80 font-mono text-xs"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const next = draft.trim();
          const said = check(next);
          setProblem(said);
          if (!said && next !== value) save(next);
        }}
      />
      {problem && <p className="text-3xs text-status-failed">{problem}</p>}
    </div>
  );
}

const issue = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : (r.error?.issues[0]?.message ?? "Not valid");

/** Signed in or not, with the button that changes it. */
export function TeamsSignIn() {
  const { settings } = useSettings();
  const t = settings.teams;
  const { data: status } = useTeamsStatus(
    `${t.connection}|${t.tenantId}|${t.clientId}|${t.transcripts}`,
  );
  const { signIn, signOut } = useTeamsSignIn();
  const state = status?.state ?? "unconfigured";
  return (
    <div
      className="flex items-center gap-3 px-3.5 py-3"
      data-testid="teams-sign-in"
      data-state={state}
    >
      {state === "connected" ? (
        <CircleCheck className="size-4 shrink-0 text-status-done" />
      ) : state === "error" ? (
        <TriangleAlert className="size-4 shrink-0 text-status-failed" />
      ) : (
        <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1 text-xs">
        <div className="font-medium">
          {state === "connected"
            ? `Signed in to Microsoft${status?.account ? ` as ${status.account.name}` : ""}`
            : state === "pending"
              ? "Waiting for you to finish signing in, in your browser"
              : state === "error"
                ? "Microsoft refused the sign-in"
                : state === "unconfigured"
                  ? "Not set up"
                  : "Not signed in to Microsoft"}
        </div>
        <div className="truncate text-muted-foreground">
          {state === "connected"
            ? status?.transcripts
              ? "Reads meeting chats and transcripts"
              : "Reads meeting and personal chats (not transcripts)"
            : state === "error"
              ? status?.error
              : state === "unconfigured"
                ? "Enter your organisation's tenant and the app's id below, then sign in."
                : "Sign in once; every project's requirements can use it."}
        </div>
      </div>
      {state === "connected" ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          <LogOut /> Sign out
        </Button>
      ) : (
        <Button
          size="sm"
          disabled={state === "unconfigured" || state === "pending" || signIn.isPending}
          onClick={() => signIn.mutate()}
        >
          <LogIn /> {state === "pending" ? "Open again" : "Sign in"}
        </Button>
      )}
    </div>
  );
}

/**
 * Settings › Microsoft Teams (`docs/teams-meeting-source.md`): where to sign in to read Teams
 * meetings into requirements briefs. The tokens stay in the OS keychain, not in agents. Read only.
 */
export function TeamsSettingsSection() {
  const { settings, update } = useSettings();
  const t = settings.teams;
  return (
    <SettingsSection
      title="Microsoft Teams"
      description="Read Teams content into a requirements brief with your own Microsoft sign-in. Read only: nothing is posted to Teams."
    >
      <SettingRow
        label="Connection"
        help="Teams web uses an undocumented Microsoft service and requires your organisation's approval. Registered app uses Microsoft Graph."
      >
        <Segmented
          value={t.connection}
          options={[
            { value: "teams_web", label: "Teams web" },
            { value: "registered", label: "Registered app" },
          ]}
          onChange={(connection) => update({ teams: { connection } })}
        />
      </SettingRow>
      <TeamsSignIn />
      {t.connection === "teams_web" ? (
        <SettingRow
          label="Teams web sign-in"
          help="No app registration is required. Opens an isolated browser to sign in. Select meeting or personal chats in the Requirements tab. Transcripts and the calendar meeting list are not yet available with this connection; upload a transcript file instead."
        >
          <span />
        </SettingRow>
      ) : (
        <>
          <SettingRow
            label="Organisation (tenant)"
            help="Your Microsoft 365 tenant id, or its domain such as acme.com."
          >
            <IdField
              label="Microsoft tenant"
              value={t.tenantId}
              placeholder="acme.com"
              check={(v) => issue(TeamsTenant.safeParse(v))}
              save={(tenantId) => update({ teams: { tenantId } })}
            />
          </SettingRow>
          <SettingRow
            label="App (client) id"
            help="The Application (client) ID of the app registered for CodeFactory in Entra ID."
          >
            <IdField
              label="Microsoft app client id"
              value={t.clientId}
              placeholder="00000000-0000-0000-0000-000000000000"
              check={(v) => issue(TeamsClientId.safeParse(v))}
              save={(clientId) => update({ teams: { clientId } })}
            />
          </SettingRow>
          <SettingRow
            label="Read transcripts"
            help="Also ask to read meeting transcripts. Most organisations need an admin to allow it; turn it off to sign in for meeting chats only. Sign in again after changing it."
          >
            <Switch
              aria-label="Read Teams transcripts"
              checked={t.transcripts}
              onCheckedChange={(transcripts) => update({ teams: { transcripts } })}
            />
          </SettingRow>
          <SettingRow
            stacked
            label="Registering the app (once, by someone who can in Entra ID)"
            help={
              <ol className="list-decimal space-y-0.5 pl-4">
                <li>
                  Entra ID › App registrations › New registration: name it CodeFactory, single
                  tenant.
                </li>
                <li>
                  Authentication › Add a platform › Mobile and desktop applications, with the
                  redirect URI <code>http://localhost{TEAMS_CALLBACK_PATH}</code> (any port
                  matches).
                </li>
                <li>
                  API permissions › Microsoft Graph › Delegated: User.Read, Calendars.Read,
                  OnlineMeetings.Read, Chat.Read, offline_access, and
                  OnlineMeetingTranscript.Read.All for transcripts. Grant admin consent if your
                  organisation requires it.
                </li>
                <li>
                  Copy the Directory (tenant) ID and Application (client) ID here. No secret is
                  needed.
                </li>
              </ol>
            }
          >
            <span />
          </SettingRow>
        </>
      )}
    </SettingsSection>
  );
}
