import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateProjectResponse, PRODUCT_STUDIO_ENV } from "@codefactory/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../src";
import { NoopUtilityService } from "../src/services/utility";
import { removeTree } from "./support/remove-tree";

/** Product Studio over HTTP on a real server, without a runner. */

const TOKEN = "s".repeat(64);
let home: string;
let server: RunningServer;
let projectId: string;
let projectDir: string;
const before = process.env[PRODUCT_STUDIO_ENV];

/**
 * Scripted utility model: answers each Product Studio job from `answers`, by job name, and
 * reports a small usage for each call it answers.
 */
const answers = new Map<string, string | null | ((prompt: string) => string)>();
class ScriptedUtility extends NoopUtilityService {
  override async complete(...args: unknown[]): Promise<string | null> {
    const scripted = answers.get(String(args[0])) ?? null;
    const answer = typeof scripted === "function" ? scripted(String(args[2])) : scripted;
    const opts = args[3] as { onUsage?: (u: unknown) => void } | undefined;
    if (answer)
      opts?.onUsage?.({
        provider: "claude",
        model: "haiku",
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0.001,
      });
    return answer;
  }
}

const critique = JSON.stringify({
  verdict: "concern",
  line: "Site visits need a booking step.",
  points: ["Add slot booking"],
});
for (const who of ["experience", "policy", "codebase", "users"])
  answers.set(`studio.debate.${who}`, critique);

const waitFor = async <T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> => {
  const until = Date.now() + 10_000;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
};

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // biome-ignore lint/suspicious/noExplicitAny: test reads loosely
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "codefactory-studio-"));
  projectDir = join(home, "loans");
  mkdirSync(join(projectDir, "docs", "sops"), { recursive: true });
  mkdirSync(join(projectDir, "src"), { recursive: true });
  writeFileSync(join(projectDir, "README.md"), "# Loans\nHome loan origination.");
  writeFileSync(
    join(projectDir, "docs", "credit-policy.md"),
    "4.2.1 Valuations over $2m need a site visit.",
  );
  writeFileSync(join(projectDir, "docs", "sops", "settlement.md"), "Settlement happens on day 5.");
  writeFileSync(join(projectDir, "src", "valuation.ts"), "export const x = 1;");
  server = await startServer({
    port: 0,
    dataDir: join(home, "data"),
    token: TOKEN,
    runner: false,
    secrets: "memory",
    checkSetupOnStart: false,
    userHome: home,
    utility: new ScriptedUtility(),
  });
  const created = await api("POST", "/projects", { source: { type: "local", path: projectDir } });
  projectId = CreateProjectResponse.parse(created.body).project.id;
}, 60_000);

afterAll(async () => {
  if (before === undefined) delete process.env[PRODUCT_STUDIO_ENV];
  else process.env[PRODUCT_STUDIO_ENV] = before;
  await server?.close();
  await removeTree(home);
});

describe("Product Studio routes", () => {
  it("answer 404 while switched off, and an empty record once switched on", async () => {
    delete process.env[PRODUCT_STUDIO_ENV];
    const off = await api("GET", `/projects/${projectId}/studio`);
    expect(off.status).toBe(404);
    expect(off.body.error.code).toBe("studio_off");
    expect((await api("GET", "/snapshot")).body.features).toEqual({ productStudio: false });
    process.env[PRODUCT_STUDIO_ENV] = "1";
    expect((await api("GET", "/snapshot")).body.features).toEqual({ productStudio: true });
    const res = await api("GET", `/projects/${projectId}/studio`);
    expect(res.status).toBe(200);
    expect(res.body.doc).toMatchObject({ projectId, sources: [], domains: [] });
    // A local project hands stories to the factory too; its pull requests need GitHub.
    expect(res.body.handoff.ready).toBe(true);
    expect(res.body.handoff.note).toMatch(/factory is off|no GitHub remote/);
  });

  it("drafts the vision file from a paragraph, saved through the vision route", async () => {
    const base = `/projects/${projectId}/studio`;
    expect((await api("GET", base)).body.vision).toMatchObject({ exists: false, goals: [] });
    answers.set(
      "studio.vision",
      "Here it is:\n```markdown\n# Vision\n\nBrokers get home loans decided in a day.\n\n## Goals\n- Same-day decisions: 80% within 24 hours\n- Fewer manual valuations\n\n## Protected areas\n- `**/auth/**`\n```",
    );
    const paragraph =
      "We help brokers get home loans approved. Most loans should be decided the same day.";
    const started = await api("POST", `${base}/vision/draft`, { paragraph });
    expect(started.status).toBe(200);
    const ready = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.vision.draft?.status !== "drafting",
    );
    const draft = ready.body.doc.vision.draft;
    expect(draft.status).toBe("ready");
    expect(draft.contents).toMatch(/^# Vision\n/);
    expect(draft.contents).not.toMatch(/```/);

    // Saving the file is the approval: the scan and the factory read the same file.
    const saved = await api("PUT", `/projects/${projectId}/vision`, { contents: draft.contents });
    expect(saved.status).toBe(200);
    const after = await api("DELETE", `${base}/vision/draft`);
    expect(after.body.doc.vision.draft).toBeNull();
    expect(after.body.vision).toMatchObject({
      exists: true,
      goals: [
        { id: "g1", title: "Same-day decisions: 80% within 24 hours" },
        { id: "g2", title: "Fewer manual valuations" },
      ],
    });

    // No model answering: the draft fails with a reason and can be written by hand.
    answers.delete("studio.vision");
    await api("POST", `${base}/vision/draft`, { paragraph });
    const failed = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.vision.draft?.status !== "drafting",
    );
    expect(failed.body.doc.vision.draft).toMatchObject({ status: "failed" });
    expect(failed.body.doc.vision.draft.error).toMatch(/No agent answered/);
    answers.set("studio.vision", "Sure, sounds good.");
    await api("POST", `${base}/vision/draft`, { paragraph });
    const unreadable = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.vision.draft?.status !== "drafting",
    );
    expect(unreadable.body.doc.vision.draft.error).toMatch(/wasn't a vision file/);
    answers.delete("studio.vision");
    const discarded = await api("DELETE", `${base}/vision/draft`);
    expect(discarded.body.doc.vision.draft).toBeNull();
  });

  it("adds sources inside the project and scans them into the backlog", async () => {
    const base = `/projects/${projectId}/studio`;
    const file = await api("POST", `${base}/sources`, {
      kind: "file",
      title: "Credit policy",
      path: "docs/credit-policy.md",
    });
    expect(file.status).toBe(200);
    await api("POST", `${base}/sources`, { kind: "folder", title: "SOPs", path: "docs/sops" });
    await api("POST", `${base}/sources`, {
      kind: "note",
      title: "Broker FAQ",
      text: "Brokers ask for status daily.",
    });
    // A meeting read the way Requirements reads one; its text stays in the data folder.
    const meeting = await api("POST", `${base}/sources/read`, {
      from: "text",
      kind: "transcript",
      title: "Broker call",
      text: "Brokers said valuations over $2m take a week because visits are booked by email.",
    });
    expect(meeting.status).toBe(200);
    expect(meeting.body.doc.sources.at(-1)).toMatchObject({
      kind: "read",
      readKind: "transcript",
      origin: "pasted",
      text: "",
    });
    const outside = await api("POST", `${base}/sources`, {
      kind: "file",
      title: "x",
      path: "../x.md",
    });
    expect(outside.status).toBe(400);
    const dup = await api("POST", `${base}/sources`, {
      kind: "folder",
      title: "again",
      path: "docs/sops/",
    });
    expect(dup.body.error.code).toBe("studio_source_duplicate");
    const listed = (await api("GET", base)).body.doc.sources;
    expect(listed.map((x: { title: string }) => x.title)).toEqual([
      "Credit policy",
      "SOPs",
      "Broker FAQ",
      "Broker call",
    ]);
    const policyId = listed[0].id;

    answers.set(
      "studio.evidence",
      JSON.stringify({
        evidence: [
          { location: "4.2.1", claim: "Valuations over $2m need a site visit.", kind: "rule" },
        ],
      }),
    );
    const map = {
      summary: "Valuation is partly built.",
      domains: [
        {
          name: "Valuation",
          capabilities: [
            { name: "Desktop valuation", state: "built" },
            {
              name: "Site visit",
              state: "missing",
              gap: { impact: "high", line: "Big loans wait on email bookings", goalId: "g1" },
            },
          ],
        },
      ],
    };
    answers.set("studio.map", JSON.stringify(map));
    // The current state: one agent maps the (small) codebase, then the roll-up; each capability
    // is checked against its code.
    answers.set(
      "studio.codebase",
      JSON.stringify({
        purpose: "Home loan origination.",
        features: [{ name: "Order a desktop valuation", at: "src/valuation.ts:1" }],
        screens: [{ name: "Valuation", at: "" }],
        terms: ["valuation"],
      }),
    );
    answers.set(
      "studio.codebase.map",
      JSON.stringify({
        domains: [
          {
            name: "Valuation",
            capabilities: [{ name: "Desktop valuation", units: ["."], at: ["src/valuation.ts:1"] }],
          },
        ],
      }),
    );
    answers.set("studio.verify", (prompt) =>
      JSON.stringify(
        prompt.includes("Desktop valuation")
          ? {
              state: "built",
              line: "src/valuation.ts orders it.",
              code: [{ location: "src/valuation.ts:1", claim: "Orders desktop valuations" }],
            }
          : { state: "missing", line: "No booking code.", code: [] },
      ),
    );
    answers.set(
      "studio.map.revise",
      JSON.stringify({ ...map, decision: { agreed: "Site visits are missing.", disagreed: "" } }),
    );
    const breakdown = {
      epics: [
        {
          title: "Book site visits",
          source: { kind: "source", ref: policyId, label: "Credit policy 4.2.1" },
          stories: [
            { title: "Flag loans over $2m", acceptanceCriteria: ["A $2.1m loan is flagged"] },
            { title: "Offer visit slots", acceptanceCriteria: ["Three slots are offered"] },
          ],
        },
      ],
    };
    answers.set("studio.breakdown", JSON.stringify(breakdown));
    answers.set(
      "studio.breakdown.revise",
      JSON.stringify({ ...breakdown, decision: { agreed: "Two stories.", disagreed: "" } }),
    );
    // With real code, synthesis asks for the current state first.
    for (let i = 0; i < 20; i++) {
      writeFileSync(join(projectDir, "src", `part${i}.ts`), "export const y = 2;\n".repeat(5));
    }
    expect((await api("GET", base)).body.code.real).toBe(true);
    expect((await api("POST", `${base}/scans`, {})).status).toBe(409);
    await api("POST", `${base}/codebase`, {});
    const mapped = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.codebase?.status !== "indexing",
    );
    expect(mapped.body.doc.codebase).toMatchObject({ status: "done", units: 1, refreshed: 1 });
    expect(mapped.body.doc.codebase.asIs[0].capabilities[0].name).toBe("Desktop valuation");
    // Unchanged code is reused on Refresh.
    await api("POST", `${base}/codebase`, {});
    const again = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.codebase?.status !== "indexing",
    );
    expect(again.body.doc.codebase).toMatchObject({ status: "done", reused: 1, refreshed: 0 });
    await api("POST", `${base}/scans`, {});
    const done = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.scans[0]?.status !== "running",
    );
    // The first synthesis puts only what the code already does on the map; everything to build
    // waits in Review, and accepting it brings it onto the map.
    const first = done.body.doc.scans[0];
    expect(first.status).toBe("done");
    expect(first.changes).toBeGreaterThan(0);
    expect(
      done.body.doc.domains.flatMap((d: { capabilities: { state: string }[] }) => d.capabilities),
    ).toEqual(
      done.body.doc.domains
        .flatMap((d: { capabilities: { state: string }[] }) => d.capabilities)
        .filter((c: { state: string }) => c.state === "built"),
    );
    // No epic or story is on the map, so the backlog holds no work, until something is accepted.
    const backlog = (await api("GET", base)).body.doc;
    expect(
      backlog.domains.flatMap((d: { capabilities: { epics: unknown[] }[] }) =>
        d.capabilities.flatMap((c) => c.epics),
      ),
    ).toEqual([]);
    const waiting = done.body.doc.changes
      .filter((c: { status: string; op: string }) => c.status === "pending" && c.op !== "dispute")
      .map((c: { id: string }) => c.id);
    const settled = await api("POST", `${base}/changes/decide`, {
      ids: waiting,
      decision: "accept",
    });
    expect(settled.body.doc.domains[0].capabilities).toHaveLength(2);
    const scan = first;
    expect(scan.read.join(" ")).toMatch(/Credit policy: 1 pieces of evidence/);
    expect(scan.debate.map((t: { step: string; who: string }) => `${t.step}:${t.who}`)).toContain(
      "critique:policy",
    );
    expect(scan.usage.calls).toBeGreaterThan(8);
    expect(done.body.doc.appProfiles[0]).toMatchObject({ module: ".", status: "done" });
    expect(scan.debate.some((t: { step: string }) => t.step === "check")).toBe(true);
    // Each piece of work says when it ended, for the live log.
    expect(scan.debate.every((t: { endedAt: string | null }) => t.endedAt !== null)).toBe(true);
    expect(
      done.body.doc.evidence.some((e: { location: string }) => e.location === "src/valuation.ts:1"),
    ).toBe(true);
    expect(done.body.usage.total.costUsd).toBeGreaterThan(0);
    expect(done.body.doc.evidence.length).toBeGreaterThan(0);
    const site = settled.body.doc.domains[0].capabilities.find(
      (c: { name: string }) => c.name === "Site visit",
    );
    expect(site).toMatchObject({ name: "Site visit", state: "missing", gap: { impact: "high" } });
    // Its own breakdown's verdict, never the one on the whole map.
    expect(site.decision.agreed).toBe("Two stories.");
    expect(site.epics[0].source).toMatchObject({ kind: "source", label: "Credit policy 4.2.1" });
    // Runs and the current state are kept in the project's working data file, not the event log.
    expect(done.body.storage.work).toBeGreaterThan(0);
    const cleared = await api("POST", `${base}/clear`, { what: "code" });
    expect(cleared.body.doc.codebase).toBeNull();
    expect(cleared.body.doc.domains).toHaveLength(1);
    await api("POST", `${base}/codebase`, {});
    await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.codebase?.status === "done",
    );

    // A second synthesis only proposes: a new capability waits for review, the map stays.
    const withSettlement = {
      ...map,
      domains: [
        {
          ...map.domains[0],
          capabilities: [
            ...(map.domains[0]?.capabilities ?? []).map((c, i) => ({
              ...c,
              id: settled.body.doc.domains[0].capabilities[i].id,
            })),
            {
              name: "Settlement booking",
              state: "missing",
              gap: { impact: "low", line: "Manual" },
            },
          ],
        },
      ],
    };
    answers.set("studio.map", JSON.stringify(withSettlement));
    const settlement = {
      epics: [
        {
          title: "Book settlements",
          stories: [{ title: "Pick a settlement day", acceptanceCriteria: ["A day is picked"] }],
        },
      ],
    };
    answers.set("studio.breakdown", JSON.stringify(settlement));
    answers.set("studio.breakdown.revise", JSON.stringify(settlement));
    // The policy specialist's objection isn't taken, goes back in round 2, and is the person's to
    // settle: it waits for them as a decision. (Any other concern left over is only a note.)
    answers.set(
      "studio.debate.policy",
      JSON.stringify({ verdict: "object", kind: "human", line: "Cite clause 4.2.1.", points: [] }),
    );
    answers.set(
      "studio.map.revise",
      JSON.stringify({
        ...withSettlement,
        open: [{ who: "policy", concern: "Cite clause 4.2.1" }],
      }),
    );
    await api("POST", `${base}/scans`, {});
    const second = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.scans[0]?.status !== "running",
    );
    expect(second.body.doc.scans[0].read.join(" ")).toMatch(/Credit policy: unchanged/);
    expect(second.body.doc.domains[0].capabilities).toHaveLength(2);
    const pending = second.body.doc.changes.filter(
      (c: { status: string }) => c.status === "pending",
    );
    expect(pending.map((c: { op: string }) => c.op)).toEqual(
      expect.arrayContaining(["add-epic", "dispute"]),
    );
    expect(
      second.body.doc.scans[0].debate.some((t: { step: string }) => t.step === "respond"),
    ).toBe(true);
    const accepted = await api("POST", `${base}/changes/decide`, {
      ids: pending.map((c: { id: string }) => c.id),
      decision: "accept",
    });
    expect(accepted.body.doc.domains[0].capabilities.map((c: { name: string }) => c.name)).toEqual([
      "Desktop valuation",
      "Site visit",
      "Settlement booking",
    ]);

    const removed = await api("DELETE", `${base}/sources/${listed[2].id}`);
    expect(removed.body.doc.sources).toHaveLength(3);
  });

  it("takes decisions on stories", async () => {
    const base = `/projects/${projectId}/studio`;
    const stories = (await api("GET", base)).body.doc.domains[0].capabilities[1].epics[0].stories;
    const [flag, slots] = stories;
    const edited = await api("PUT", `${base}/stories/${flag.id}`, {
      acceptanceCriteria: ["A $2.1m loan is flagged", "A $1.9m loan is not"],
      status: "accepted",
    });
    const after = edited.body.doc.domains[0].capabilities[1].epics[0].stories;
    expect(after[0]).toMatchObject({
      status: "accepted",
      acceptanceCriteria: [expect.any(String), "A $1.9m loan is not"],
    });
    const decided = await api("POST", `${base}/stories/decide`, {
      storyIds: [flag.id, slots.id],
      status: "rejected",
    });
    expect(
      decided.body.doc.domains[0].capabilities[1].epics[0].stories.map(
        (s: { status: string }) => s.status,
      ),
    ).toEqual(["rejected", "rejected"]);
    expect((await api("PUT", `${base}/stories/nope`, { status: "accepted" })).status).toBe(404);
  });

  it("brainstorms on a capability and adds the ideas as proposed stories", async () => {
    const base = `/projects/${projectId}/studio`;
    const site = (await api("GET", base)).body.doc.domains[0].capabilities[1];
    answers.set(
      "studio.brainstorm",
      JSON.stringify({
        answer: "- Brokers could book the visit themselves.",
        epicTitle: "Broker self-service visits",
        ideas: [
          { title: "Broker picks a visit slot", acceptanceCriteria: ["A slot can be picked"] },
          { title: "Valuer confirms the slot" },
        ],
      }),
    );
    await api("POST", `${base}/brainstorm`, {
      kind: "capability",
      id: site.id,
      question: "How could brokers book visits without email?",
    });
    const done = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.brainstorms[0]?.rounds[0]?.status !== "thinking",
    );
    const round = done.body.doc.brainstorms[0].rounds[0];
    expect(round).toMatchObject({ status: "done", epicTitle: "Broker self-service visits" });
    const adopted = await api("POST", `${base}/brainstorm/adopt`, {
      targetId: site.id,
      roundId: round.id,
      ideas: [0],
    });
    const epic = adopted.body.doc.domains[0].capabilities[1].epics.at(-1);
    expect(epic).toMatchObject({
      title: "Broker self-service visits",
      source: { kind: "brainstorm" },
      stories: [{ title: "Broker picks a visit slot", status: "proposed", fromBrainstorm: true }],
    });
    expect(adopted.body.doc.brainstorms[0].rounds[0].ideas[0].storyId).toBe(epic.stories[0].id);
    const cleared = await api("DELETE", `${base}/brainstorm/${site.id}`);
    expect(cleared.body.doc.brainstorms).toEqual([]);
  });

  it("watches a policy clause by clause and drafts a change from a signal", async () => {
    const base = `/projects/${projectId}/studio`;
    const policy = (await api("GET", base)).body.doc.sources.find(
      (x: { title: string }) => x.title === "Credit policy",
    );
    expect(policy.clauses.map((c: { id: string }) => c.id)).toEqual(["4.2.1"]);
    // The policy changes: clause 4.2.1 is reworded and 4.2.2 is added.
    writeFileSync(
      join(projectDir, "docs", "credit-policy.md"),
      "4.2.1 Valuations over $1.5m need a site visit.\n4.2.2 Rental income counts at 80%.",
    );
    expect((await api("POST", `${base}/signals/check`)).status).toBe(200);
    const raised = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.signals.some((g: { kind: string }) => g.kind === "policy"),
    );
    const signal = raised.body.doc.signals.find((g: { kind: string }) => g.kind === "policy");
    expect(signal.clauses.map((c: { id: string; change: string }) => [c.id, c.change])).toEqual([
      ["4.2.1", "changed"],
      ["4.2.2", "added"],
    ]);
    // Drafting puts an epic of proposed stories under the capability the agent picks.
    const site = raised.body.doc.domains[0].capabilities[1];
    answers.set(
      "studio.signal",
      JSON.stringify({
        capabilityId: site.id,
        why: "Clause 4.2.1 lowers the site-visit threshold.",
        epicTitle: "Site visits from $1.5m",
        stories: [{ title: "Ask for a site visit over $1.5m", acceptanceCriteria: ["4.2.1"] }],
      }),
    );
    await api("POST", `${base}/signals/${signal.id}/draft`);
    const drafted = await waitFor(
      () => api("GET", base),
      (r) =>
        r.body.doc.signals.find((g: { id: string }) => g.id === signal.id).status !== "drafting",
    );
    const after = drafted.body.doc.signals.find((g: { id: string }) => g.id === signal.id);
    expect(after.status).toBe("proposed");
    // The epic waits in Review changes until the person accepts it.
    const change = drafted.body.doc.changes.find(
      (c: { runId: string }) => c.runId === `signal:${signal.id}`,
    );
    expect(change).toMatchObject({ op: "add-epic", status: "pending" });
    const taken = await api("POST", `${base}/changes/decide`, {
      ids: [change.id],
      decision: "accept",
    });
    const epic = taken.body.doc.domains[0].capabilities[1].epics.find(
      (e: { id: string }) => e.id === after.epicId,
    );
    expect(epic.source).toMatchObject({ kind: "signal", ref: signal.id });
    // Accepting the change is the yes to its stories.
    expect(epic.stories[0].status).toBe("accepted");
    // A signal the person adds, then dismisses.
    const added = await api("POST", `${base}/signals`, {
      kind: "incident",
      title: "Valuation timeouts",
    });
    const incident = added.body.doc.signals[0];
    expect(incident.kind).toBe("incident");
    const dismissed = await api("DELETE", `${base}/signals/${incident.id}`);
    expect(dismissed.body.doc.signals[0].status).toBe("dismissed");
  });

  it("has the specialists review an epic, each from their angle", async () => {
    const base = `/projects/${projectId}/studio`;
    const epic = (await api("GET", base)).body.doc.domains[0].capabilities[1].epics[0];
    const say = (verdict: string, line: string) => JSON.stringify({ verdict, line, points: [] });
    answers.set("studio.review.experience", say("agree", "Brokers can follow this."));
    answers.set(
      "studio.review.policy",
      say("object", "Credit policy 4.2.1 also needs a valuer's sign-off."),
    );
    answers.set("studio.review.codebase", say("concern", "Story 2 repeats the booking module."));
    answers.delete("studio.review.users");
    const started = await api("POST", `${base}/epics/${epic.id}/review`);
    expect(started.status).toBe(200);
    const done = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.domains[0].capabilities[1].epics[0].review?.status !== "reviewing",
    );
    const review = done.body.doc.domains[0].capabilities[1].epics[0].review;
    expect(review.status).toBe("done");
    expect(
      review.notes.map((n: { specialist: string; verdict: string }) => [n.specialist, n.verdict]),
    ).toEqual([
      ["experience", "agree"],
      ["policy", "object"],
      ["codebase", "concern"],
    ]);
    expect(review.missing).toEqual(["users"]);
    expect((await api("POST", `${base}/epics/nope/review`)).status).toBe(404);
  });

  it("maps an old app module by module into features, rules and contracts", async () => {
    const base = `/projects/${projectId}/studio`;
    const legacyDir = join(home, "old-loans");
    mkdirSync(join(legacyDir, "apps", "valuation"), { recursive: true });
    writeFileSync(
      join(legacyDir, "apps", "valuation", "Rules.java"),
      "class Rules {\n  boolean visit(long amount) { return amount > 2000000; }\n}\n",
    );
    const added = await api("POST", `${base}/sources`, {
      kind: "legacy",
      title: "Old loans app",
      path: legacyDir,
    });
    expect(added.status).toBe(200);
    expect(added.body.legacy.modules).toEqual(["apps/valuation"]);
    const site = added.body.doc.domains[0].capabilities[1];
    let reads = 0;
    answers.set("studio.legacy.match", JSON.stringify({ items: [{ n: 1, id: site.id }] }));
    answers.set("studio.legacy", () => {
      reads++;
      return JSON.stringify({
        features: [
          {
            name: "Site visit check",
            code: [{ path: "apps/valuation/Rules.java", line: 2 }],
            rules: [
              {
                statement: "Loans over $2,000,000 need a site visit",
                code: { path: "apps/valuation/Rules.java", line: 2 },
              },
            ],
            calls: ["Order valuation"],
          },
        ],
        contracts: [
          {
            name: "Order valuation",
            target: "Valuer API POST /orders",
            fields: [{ name: "type", type: "string", values: ["DESKTOP", "VISIT"] }],
          },
        ],
      });
    });
    await api("POST", `${base}/legacy/scan`, { module: "apps/valuation" });
    const done = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.legacyScans[0]?.status !== "scanning",
    );
    expect(done.body.doc.legacyScans[0]).toMatchObject({ status: "done", progress: null });
    // Over HTTP the view leaves the inventory out and names its version; it comes on its own.
    expect(done.body.legacy.inventory).toEqual([]);
    const inv = await api("GET", `${base}/legacy/inventory`);
    expect(inv.body.version).toBe(done.body.legacy.inventoryVersion);
    const mod = inv.body.inventory[0];
    expect(mod.features[0]).toMatchObject({
      id: "LF-VALUATION-01",
      capabilityId: site.id,
      rules: [{ id: "BR-VALUATION-001", status: "keep" }],
      contractIds: ["CT-VALUATION-01"],
    });
    // The inventory is a file in the project, reviewed like code.
    expect(
      existsSync(join(projectDir, ".codefactory", "studio", "legacy", "apps-valuation.json")),
    ).toBe(true);

    const epic = site.epics[0];
    await api("PUT", `${base}/legacy/features/LF-VALUATION-01`, {
      treatment: "carry",
      epicId: epic.id,
    });
    const changed = await api("PUT", `${base}/legacy/rules/BR-VALUATION-001`, {
      status: "changed",
      newStatement: "Loans over $2,500,000 need a site visit",
    });
    expect(changed.body.legacy.inventoryVersion).not.toBe(inv.body.version);
    const inventory = async () => (await api("GET", `${base}/legacy/inventory`)).body.inventory;
    expect((await inventory())[0].features[0]).toMatchObject({
      treatment: "carry",
      epicId: epic.id,
      rules: [{ status: "changed", newStatement: "Loans over $2,500,000 need a site visit" }],
    });
    // A rescan keeps the ids and the decisions, and asks no agent about code that hasn't changed.
    await api("POST", `${base}/legacy/scan`, { module: "apps/valuation" });
    const again = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.legacyScans[0]?.status !== "scanning",
    );
    expect(again.body.doc.legacyScans[0]?.status).toBe("done");
    expect((await inventory())[0].features[0]).toMatchObject({
      id: "LF-VALUATION-01",
      treatment: "carry",
      rules: [{ id: "BR-VALUATION-001", status: "changed" }],
    });
    expect(reads).toBe(1);
  });

  it("takes one area through: both sides read, compared, and its gaps found", async () => {
    const base = `/projects/${projectId}/studio`;
    mkdirSync(join(projectDir, "src", "visits"), { recursive: true });
    writeFileSync(
      join(projectDir, "src", "visits", "order.ts"),
      'export const order = () => post("/orders", { type: "HOME_VISIT" });\n',
    );
    answers.set(
      "studio.areas",
      JSON.stringify({
        areas: [{ name: "Site visits", code: ["."], legacy: ["."], live: [] }],
      }),
    );
    expect((await api("POST", `${base}/areas`)).status).toBe(200);
    const found = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.outline?.status !== "running",
    );
    expect(found.body.doc.outline).toMatchObject({ status: "done", error: null });
    const area = found.body.doc.areas.find((a: { kind: string }) => a.kind === "area");
    expect(area).toMatchObject({ name: "Site visits", code: ["src/*", "src/visits"] });
    expect((await api("PUT", `${base}/areas/${area.id}`, { code: ["nope"] })).status).toBe(400);
    expect((await api("POST", `${base}/areas/nope/analyse`)).status).toBe(404);

    answers.set(
      "studio.codebase",
      JSON.stringify({
        purpose: "Orders visits.",
        features: [{ name: "Order a site visit", at: "src/visits/order.ts:1" }],
      }),
    );
    answers.set(
      "studio.codebase.map",
      JSON.stringify({
        domains: [
          {
            name: "Whatever",
            capabilities: [{ name: "Order a site visit", at: ["src/visits/order.ts:1"] }],
          },
        ],
      }),
    );
    answers.set("studio.parity", JSON.stringify({ items: [] }));
    answers.set(
      "studio.contract",
      JSON.stringify({
        found: "yes",
        target: "POST /orders",
        code: { path: "src/visits/order.ts", line: 1 },
        fields: [
          {
            name: "type",
            type: "string",
            sameValue: true,
            values: [
              { own: "HOME_VISIT", sent: "HOME_VISIT", means: "VISIT", code: null },
              { own: "DESKTOP", sent: "DESKTOP", means: "DESKTOP", code: null },
            ],
          },
        ],
      }),
    );
    answers.set("studio.map", JSON.stringify({ summary: "Nothing else.", domains: [] }));
    const started = await api("POST", `${base}/areas/${area.id}/analyse`);
    expect(started.body.doc.areaWork[0]).toMatchObject({ areaId: area.id, status: "reading" });
    const done = await waitFor(
      () => api("GET", base),
      (r) => ["done", "failed"].includes(r.body.doc.areaWork[0]?.status),
    );
    expect(done.body.doc.areaWork[0]).toMatchObject({ status: "done", error: null });
    expect(done.body.doc.scans[0]).toMatchObject({ areaId: area.id, status: "done" });
    const wrong = done.body.doc.parity.flatMap((p: { items: { kind: string }[] }) => p.items);
    expect(wrong.find((i: { kind: string }) => i.kind === "enum")).toMatchObject({
      result: "different",
      system: "Order valuation",
      values: [
        { legacy: "DESKTOP", current: "DESKTOP", sent: "DESKTOP", ok: true },
        { legacy: "VISIT", current: "HOME_VISIT", sent: "HOME_VISIT", ok: false },
      ],
    });
    // One bug for the call, however many fields of it are wrong.
    const bugs = done.body.doc.changes.filter(
      (c: { op: string; status: string }) => c.op === "add-bug" && c.status === "pending",
    );
    expect(bugs).toHaveLength(1);
    expect(bugs[0].story.acceptanceCriteria).toEqual([
      '"HOME_VISIT" is sent to Order valuation as "VISIT"',
    ]);

    const same = await api("PUT", `${base}/legacy/systems`, {
      system: "Order valuation",
      changed: true,
    });
    expect(same.body.doc.changedSystems).toEqual(["Order valuation"]);
  });
});
