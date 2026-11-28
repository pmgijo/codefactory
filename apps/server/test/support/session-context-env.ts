import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ProviderInfo,
  Settings,
  StartSessionRequest,
  type StartSessionRequestInit,
  type UserInput,
} from "@codefactory/contracts";
import { vi } from "vitest";
import { openDatabase } from "../../src/db/client";
import { EventStore } from "../../src/events/store";
import type { ContextService } from "../../src/services/context/context-service";
import { SessionRepo } from "../../src/services/sessions/repo";
import {
  SessionService,
  type SessionServiceDeps,
} from "../../src/services/sessions/session-service";
import { CDD_DOC, type ContextEnv, createContextEnv } from "./context-env";
import { removeTree } from "./remove-tree";

const caps: ProviderInfo["capabilities"] = {
  resume: true,
  steer: true,
  interrupt: true,
  approvals: true,
  userQuestions: true,
  subagents: false,
  rollback: false,
  fork: false,
  images: false,
  planMode: true,
  reasoningEffort: true,
  mcp: true,
  skills: false,
};

/** A session service over a real database and a real context library, with a scripted launcher. */
export interface SessionContextEnv {
  context: ContextEnv;
  repo: SessionRepo;
  /** The first input of each start the launcher was asked to make, in order. */
  launched: Array<UserInput | undefined>;
  start: (over: Partial<StartSessionRequestInit>) => Promise<string>;
  close: () => Promise<void>;
}

/** A service for project `p1` whose folder is `folder`, reading its library through `context`. */
function serviceFor(
  repo: SessionRepo,
  folder: string,
  context: ContextService,
  launched: SessionContextEnv["launched"],
): SessionService {
  return new SessionService({
    repo,
    projects: {
      get: () => ({
        id: "p1",
        path: folder,
        defaultProvider: null,
        archivedAt: null,
        autonomy: null,
      }),
    },
    runner: {
      providers: () => [{ id: "claude", displayName: "claude", models: [], capabilities: caps }],
      isConnected: () => true,
    },
    settings: { get: () => Settings.parse({}) },
    // Messages here carry no pasted images or files, so there is nothing to keep or resolve.
    artifacts: {
      resolveAttachments: (input: UserInput) => input,
      externalizeAttachments: (input: UserInput) => input,
    },
    launcher: {
      launch: vi.fn(async (_id: string, opts: { input?: UserInput }) => {
        launched.push(opts.input);
      }),
    },
    context,
  } as unknown as SessionServiceDeps);
}

export function createSessionContextEnv(library: Record<string, string>): SessionContextEnv {
  const context = createContextEnv();
  for (const [path, text] of Object.entries(library)) context.put(path, text);
  const home = mkdtempSync(join(tmpdir(), "codefactory-session-context-"));
  const database = openDatabase(join(home, "codefactory.db"));
  const repo = new SessionRepo(database.db, new EventStore(database.db));
  const launched: SessionContextEnv["launched"] = [];
  const sessions = serviceFor(repo, context.repo, context.context, launched);
  return {
    context,
    repo,
    launched,
    start: async (over) => {
      const res = await sessions.start(
        StartSessionRequest.parse({ projectId: "p1", purpose: `Work ${Math.random()}`, ...over }),
      );
      if (res.status !== "started") throw new Error(res.status);
      return res.sessionId;
    },
    async close() {
      database.close();
      await removeTree(home);
      await context.close();
    },
  };
}

export { CDD_DOC };
