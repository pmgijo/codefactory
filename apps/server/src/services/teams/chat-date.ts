import { badRequest } from "../errors";

/** Inclusive UTC interval for a chat's messages. */
export interface ChatDateRange {
  since: Date;
  until: Date;
}

export function inChatDateRange(
  time: string | undefined,
  range: ChatDateRange | undefined,
): boolean {
  if (!range) return true;
  const timestamp = time ? Date.parse(time) : Number.NaN;
  if (!Number.isFinite(timestamp)) {
    throw badRequest(
      "A chat message has no valid timestamp, so the date filter can't be applied. Try reading all messages instead.",
      "teams_message_date_invalid",
    );
  }
  return timestamp >= range.since.getTime() && timestamp <= range.until.getTime();
}
