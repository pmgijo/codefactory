import type { TeamsChat } from "@codefactory/contracts";
import { type Graph, isChatId } from "./graph";

/**
 * The person's Teams chats (`docs/teams-meeting-source.md`): group, one-to-one and meeting chats
 * they are a member of, found by name. Graph can't search chats by name, so the most recently
 * active ones are read and matched here.
 */

/** Most chats looked through for a name. */
const MAX_CHATS = 300;

interface GraphChat {
  id: string;
  topic?: string | null;
  chatType?: string;
  lastUpdatedDateTime?: string | null;
  members?: { displayName?: string | null }[];
}

const KINDS: Record<string, TeamsChat["kind"]> = {
  group: "group",
  oneOnOne: "one_on_one",
  meeting: "meeting",
};

/** A chat's name: its topic, else its members' names (the person's own included). */
export function chatName(chat: GraphChat): string {
  const topic = chat.topic?.trim();
  if (topic) return topic;
  const names = (chat.members ?? [])
    .map((m) => m.displayName?.trim())
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return "(Unnamed chat)";
  return names.length > 4
    ? `${names.slice(0, 4).join(", ")} +${names.length - 4}`
    : names.join(", ");
}

/** The chats whose name contains `q` (any case), most recently active first; all when `q` is empty. */
export function matchChats(chats: GraphChat[], q: string): TeamsChat[] {
  const needle = q.trim().toLowerCase();
  const out: TeamsChat[] = [];
  for (const chat of chats) {
    if (!isChatId(chat.id)) continue;
    const name = chatName(chat);
    const members = (chat.members ?? []).map((m) => m.displayName ?? "").join(" ");
    if (needle && !`${name} ${members}`.toLowerCase().includes(needle)) continue;
    out.push({
      id: chat.id,
      name,
      kind: KINDS[chat.chatType ?? ""] ?? "group",
      updatedAt: chat.lastUpdatedDateTime ? new Date(chat.lastUpdatedDateTime).toISOString() : null,
    });
  }
  return out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

/** The person's chats matching `q`, at most `limit`. */
export async function findChats(graph: Graph, q: string, limit = 50): Promise<TeamsChat[]> {
  const query = new URLSearchParams({
    $expand: "members",
    $select: "id,topic,chatType,lastUpdatedDateTime",
    $orderby: "lastMessagePreview/createdDateTime desc",
    $top: "50",
  });
  const chats = await graph.all<GraphChat>(`/me/chats?${query}`, MAX_CHATS);
  return matchChats(chats, q).slice(0, limit);
}

/** One chat's name, for a source's title. */
export async function chatTitle(graph: Graph, chatId: string): Promise<string> {
  const chat = await graph.json<GraphChat>(
    `/chats/${encodeURIComponent(chatId)}?$expand=members&$select=id,topic,chatType`,
  );
  return chatName(chat);
}
