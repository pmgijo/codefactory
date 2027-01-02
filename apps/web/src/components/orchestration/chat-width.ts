/**
 * On a chat's container: its messages, their bubbles and the composer use the whole width
 * instead of the reading column. Chief's and the Assistants' chats do; agent sessions keep the column.
 */
export const FULL_WIDTH_CHAT = "[--chat-width:none] [--chat-bubble:100%]";

/** The same in a side panel, whose messages sit closer to its edges: the message box lines up. */
export const FULL_WIDTH_DOCK = `${FULL_WIDTH_CHAT} [--chat-gutter:0.75rem]`;
