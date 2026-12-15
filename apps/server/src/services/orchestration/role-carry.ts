import type { Session } from "@codefactory/contracts";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { items } from "../../db/schema";
import type { CarryOverSource } from "./role-compact";

/** How many of the person's latest messages a reset carries over. */
const USER_MESSAGES = 5;
/** Items looked through to find them (wake-ups and notices are most of a role's messages). */
const LOOKBACK = 60;

/** The injected blocks of a stored message are not the person's words. */
const INJECTED = /<codefactory_(status|updates|carry_over)\b[\s\S]*?<\/codefactory_\1>/g;

/** What a reset carries over from a role session's stored transcript (and its notes). */
export function readCarryOver(db: Db, session: Session, notes: string | null): CarryOverSource {
  const rows = db
    .select()
    .from(items)
    .where(and(eq(items.sessionId, session.id), eq(items.kind, "user_message")))
    .orderBy(desc(items.position))
    .limit(LOOKBACK)
    .all();
  const userMessages: string[] = [];
  for (const row of rows) {
    if (row.data.kind !== "user_message") continue;
    const text = row.data.input.text.replace(INJECTED, "").trim();
    // The automatic wake-up text is CodeFactory's, not the person's.
    if (!text || text.startsWith("Automatic wake-up")) continue;
    userMessages.unshift(text);
    if (userMessages.length >= USER_MESSAGES) break;
  }
  const reply = db
    .select()
    .from(items)
    .where(and(eq(items.sessionId, session.id), eq(items.kind, "assistant_message")))
    .orderBy(desc(items.position))
    .limit(1)
    .get();
  const lastReply = reply?.data.kind === "assistant_message" ? reply.data.text.trim() : "";
  return { userMessages, lastReply: lastReply || null, notes };
}
