import { TeamsJoinUrl } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { LogIn, Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/lib/search";
import { useTeamsChats, useTeamsMeetings, useTeamsSignIn, useTeamsStatus } from "@/lib/teams";
import { cn } from "@/lib/utils";

/** What to read from Teams: a meeting (by its join link) or a chat (by its id). */
export type TeamsPick = { from: "teams"; joinUrl: string } | { from: "teams_chat"; chatId: string };

/** Whether `pick` is ready to send: a chat, or a meeting link the server will read. */
export const teamsPickReady = (pick: TeamsPick | null): pick is TeamsPick =>
  pick !== null &&
  (pick.from === "teams_chat" || TeamsJoinUrl.safeParse(pick.joinUrl.trim()).success);

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

const KIND = { group: "Group chat", one_on_one: "Chat", meeting: "Meeting chat" } as const;

function Row({
  selected,
  title,
  detail,
  onClick,
}: {
  selected: boolean;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        "flex w-full min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-md border border-border px-2.5 py-1.5 text-left hover:border-input",
        selected && "border-primary bg-primary/5",
      )}
    >
      <span className="min-w-0 flex-1 break-words font-medium">{title}</span>
      <span className="max-w-full text-2xs text-muted-foreground">{detail}</span>
    </button>
  );
}

/**
 * A Teams meeting or chat to read into the brief (`docs/teams-meeting-source.md`): search the
 * person's meetings or chats by name, or paste a meeting's join link. The server reads it with
 * the person's Microsoft sign-in.
 */
export function TeamsMeetingPicker({
  pick,
  onPick,
}: {
  pick: TeamsPick | null;
  /** Something was chosen or a link typed; `title` is its name when known. */
  onPick: (pick: TeamsPick | null, title?: string) => void;
}) {
  const { data: status } = useTeamsStatus();
  const state = status?.state ?? "unconfigured";
  const [selectedWhat, setWhat] = useState<"meetings" | "chats">("meetings");
  const what = status?.connection === "teams_web" ? "chats" : selectedWhat;
  const [q, setQ] = useState("");
  const settled = useDebouncedValue(q.trim(), 300);
  const connected = state === "connected";
  const meetings = useTeamsMeetings(connected && what === "meetings", settled);
  const chats = useTeamsChats(connected && what === "chats", settled);
  const { signIn } = useTeamsSignIn();

  if (state === "unconfigured") {
    return (
      <p className="text-2xs text-muted-foreground">
        Set Teams up first in{" "}
        <Link
          to="/settings/$section"
          params={{ section: "teams" }}
          className="text-primary hover:underline"
        >
          Settings › Microsoft Teams
        </Link>
        . Until then, download the transcript from Teams (.vtt) and use File, and paste the chat.
      </p>
    );
  }
  if (!connected) {
    return (
      <div className="flex items-center gap-2">
        <p className="flex-1 text-2xs text-muted-foreground">
          {state === "error"
            ? status?.error
            : "Sign in to Microsoft to read your meetings and chats."}
        </p>
        <Button size="sm" disabled={signIn.isPending} onClick={() => signIn.mutate()}>
          <LogIn /> {state === "pending" ? "Open again" : "Sign in"}
        </Button>
      </div>
    );
  }
  const query = what === "meetings" ? meetings : chats;
  const empty =
    what === "meetings"
      ? settled
        ? `No Teams meeting in the last 90 days is called "${settled}".`
        : "No Teams meetings in the last two weeks."
      : settled
        ? `No chat matches "${settled}".`
        : "No chats.";
  const count = (what === "meetings" ? meetings.data?.meetings : chats.data?.chats)?.length ?? 0;
  const joinUrl = pick?.from === "teams" ? pick.joinUrl : "";

  return (
    <div className="space-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5 text-2xs" role="tablist">
          {(status?.connection === "teams_web"
            ? (["chats"] as const)
            : (["meetings", "chats"] as const)
          ).map((w) => (
            <button
              key={w}
              type="button"
              role="tab"
              aria-selected={what === w}
              onClick={() => setWhat(w)}
              className={cn(
                "rounded px-2 py-0.5 text-muted-foreground",
                what === w && "bg-background font-medium text-foreground shadow-xs",
              )}
            >
              {w === "meetings" ? "Meetings" : "Chats"}
            </button>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={
              what === "meetings"
                ? "Search meetings by name"
                : status?.connection === "teams_web"
                  ? "Search by topic or last sender"
                  : "Search chats by name or person"
            }
            aria-label={what === "meetings" ? "Search meetings" : "Search chats"}
            className="h-8 pl-7"
          />
        </div>
      </div>
      <div
        className="max-h-56 min-w-0 space-y-1 overflow-y-auto"
        role="listbox"
        aria-label={what === "meetings" ? "Meetings" : "Chats"}
      >
        {query.isLoading && <p className="text-2xs text-muted-foreground">Reading Teams…</p>}
        {query.error && <p className="text-2xs text-status-failed">{query.error.message}</p>}
        {!query.isLoading && !query.error && count === 0 && (
          <p className="text-2xs text-muted-foreground">{empty}</p>
        )}
        {what === "meetings"
          ? meetings.data?.meetings.map((m) => (
              <Row
                key={m.id}
                selected={joinUrl === m.joinUrl}
                title={m.subject}
                detail={`${when(m.start)}${m.organizer ? ` · ${m.organizer}` : ""}`}
                onClick={() => onPick({ from: "teams", joinUrl: m.joinUrl }, m.subject)}
              />
            ))
          : chats.data?.chats.map((c) => (
              <Row
                key={c.id}
                selected={pick?.from === "teams_chat" && pick.chatId === c.id}
                title={c.name}
                detail={`${KIND[c.kind]}${c.updatedAt ? ` · ${when(c.updatedAt)}` : ""}`}
                onClick={() => onPick({ from: "teams_chat", chatId: c.id }, c.name)}
              />
            ))}
      </div>
      {what === "meetings" && (
        <Input
          value={joinUrl}
          onChange={(e) =>
            onPick(e.target.value ? { from: "teams", joinUrl: e.target.value } : null)
          }
          placeholder="Or paste the meeting's join link: https://teams.microsoft.com/…"
          aria-label="Teams meeting link"
        />
      )}
      <p className="text-2xs text-muted-foreground">
        {what === "meetings"
          ? `Reads the meeting chat${status?.transcripts ? " and the transcript, if it was transcribed" : ""}`
          : "Reads the chat's latest messages (up to 2,000)"}
        , with your own access. Nothing is posted to Teams.
        {status?.connection === "teams_web" &&
          " For a meeting transcript, download it from Teams and add it as a file."}
      </p>
    </div>
  );
}
