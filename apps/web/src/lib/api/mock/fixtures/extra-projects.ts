import type { Project, Session } from "@codefactory/contracts";
import { ago, makeSession } from "./helpers";
import { project } from "./world";

const NAMES = [
  "Design system",
  "Mobile app",
  "Analytics pipeline",
  "Docs site",
  "Auth service",
  "Search indexer",
  "Marketing site",
  "Data warehouse",
  "Infra as code",
  "Support portal",
  "Release tooling",
  "Email templates",
  "Feature flags",
  "Image service",
  "Payments gateway",
  "Recommendations",
  "Admin console",
];

const STATUSES: Session["status"][] = ["running", "idle", "waiting", "idle", "failed", "idle"];

/**
 * The `?mock-projects=N` flag (dev only): the mock world with exactly N projects, so long and
 * short project lists can be checked. Below the three fixtures it keeps the first N; above,
 * it adds made-up projects, every third one with many sessions and one of them pinned. Zero is
 * a fresh install: no projects, no sessions (Chief's included) and an empty inbox.
 */
export function mockProjectCount(): number | null {
  if (typeof window === "undefined") return null;
  const match = /[?&]mock-projects=(\d+)/.exec(window.location.search);
  return match ? Math.max(0, Number(match[1])) : null;
}

export function withProjectCount(
  count: number,
  projects: Project[],
  sessions: Session[],
): { projects: Project[]; sessions: Session[] } {
  if (count <= projects.length) {
    const kept = projects.slice(0, count);
    const ids = new Set(kept.map((p) => p.id));
    return {
      projects: kept,
      sessions: sessions.filter((s) => s.projectId === null || ids.has(s.projectId)),
    };
  }
  const extra: Project[] = [];
  const extraSessions: Session[] = [];
  for (let i = 0; extra.length + projects.length < count; i++) {
    const name = `${NAMES[i % NAMES.length]}${i >= NAMES.length ? ` ${Math.floor(i / NAMES.length) + 1}` : ""}`;
    const slug = name.toLowerCase().replace(/\s+/g, "-");
    const id = `p-extra-${i}`;
    extra.push(
      project({
        id,
        name,
        slug,
        path: `C:\\Code\\${slug}`,
        sortOrder: projects.length + i,
        pinned: i === 2,
      }),
    );
    const many = i % 3 === 0 ? 9 : i % 3 === 1 ? 2 : 0;
    for (let n = 0; n < many; n++) {
      extraSessions.push(
        makeSession({
          id: `s-extra-${i}-${n}`,
          projectId: id,
          role: "agent",
          status: STATUSES[(i + n) % STATUSES.length] ?? "idle",
          provider: "claude",
          workKey: `task:extra-${i}-${n}`,
          purpose: `${name} task ${n + 1}`,
          updatedAt: ago(10 + n * 7),
        }),
      );
    }
  }
  // The server's order: pinned first, then `sortOrder`.
  const all = [...projects, ...extra].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return { projects: all, sessions: [...sessions, ...extraSessions] };
}
