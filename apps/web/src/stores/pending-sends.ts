import { create } from "zustand";

/**
 * A message on its way to a session, shown at the end of its transcript until the agent records
 * it (`PendingMessage`). Sending can take seconds: the agent may have been closed after sitting
 * idle and start again first, and the composer is already empty by then.
 */
export interface PendingSend {
  /** Tells one send from the next, so a late clear never removes a newer one. */
  id: string;
  text: string;
  /** How many files or images go with it. */
  attachments: number;
  /** When it was sent (ms), for the "taking a while" hint. */
  at: number;
}

interface PendingSendsState {
  /** By session id: at most one, since the composer sends one message at a time. */
  pending: Record<string, PendingSend>;
  add: (sessionId: string, send: Omit<PendingSend, "id" | "at">) => string;
  /** Remove the session's pending send, only if it is still `id` when given. */
  clear: (sessionId: string, id?: string) => void;
}

let next = 0;

export const usePendingSends = create<PendingSendsState>((set) => ({
  pending: {},
  add: (sessionId, send) => {
    next += 1;
    const id = `pending-${next}`;
    set((s) => ({ pending: { ...s.pending, [sessionId]: { ...send, id, at: Date.now() } } }));
    return id;
  },
  clear: (sessionId, id) =>
    set((s) => {
      const current = s.pending[sessionId];
      if (!current || (id && current.id !== id)) return s;
      const { [sessionId]: _gone, ...rest } = s.pending;
      return { pending: rest };
    }),
}));
