import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CDD_DOC,
  createSessionContextEnv,
  type SessionContextEnv,
} from "./support/session-context-env";

/**
 * What the first message of a session a person starts carries of the project's context library
 * (§12.7), and what is recorded of it.
 */

const LIBRARY = {
  "regulatory/aml-kyc/cdd-requirements.md": CDD_DOC,
  "security/pii-handling.md":
    "---\ntitle: PII handling\nsummary: Mask account numbers in logs.\nkeywords: [pii, logging]\n---\nNever log a full account number.",
  "process/escalation.md": "---\ntitle: Escalation matrix\ninject: manual\n---\nWho to call.",
};

let env: SessionContextEnv;
beforeEach(() => {
  env = createSessionContextEnv(LIBRARY);
});
afterEach(() => env.close());

describe("a person's first message carries the project's context", () => {
  it("puts the matching summaries ahead of the message, untouched, and records what was sent", async () => {
    const text = "Add KYC checks, and stop logging PII";
    const id = await env.start({ input: { text } });
    const sent = env.launched[0]?.text ?? "";
    expect(sent.startsWith("<context>\n")).toBe(true);
    expect(sent.endsWith(`\n</context>\n\n${text}`)).toBe(true);
    expect(sent).toContain("`security/pii-handling` (PII handling): Mask account numbers in logs.");
    const context = env.repo.find(id)?.startMeta?.context;
    // Ranked by how many of a document's terms the message mentions: two for PII, one for CDD.
    expect(context?.sent.map((d) => [d.slug, d.reason])).toEqual([
      ["security/pii-handling", "match"],
      ["regulatory/aml-kyc/cdd-requirements", "match"],
    ]);
    expect(context?.sent[0]?.matched).toEqual(["pii", "logging"]);
    // A document that is only sent when an agent asks is never put in the message.
    expect(context?.sent.map((d) => d.slug)).not.toContain("process/escalation");
  });

  it("applies what the person removed and added, and counts only what went out", async () => {
    const id = await env.start({
      input: { text: "Add KYC checks" },
      context: {
        exclude: ["regulatory/aml-kyc/cdd-requirements"],
        include: ["security/pii-handling"],
      },
    });
    const context = env.repo.find(id)?.startMeta?.context;
    expect(context?.sent.map((d) => [d.slug, d.reason])).toEqual([
      ["security/pii-handling", "added"],
    ]);
    expect(env.launched[0]?.text).not.toContain("cdd-requirements");
    const docs = env.context.context.library("p1").docs;
    const injected = (slug: string) => docs.find((d) => d.slug === slug)?.stats.timesInjected;
    expect(injected("security/pii-handling")).toBe(1);
    expect(injected("regulatory/aml-kyc/cdd-requirements")).toBe(0);
  });

  it("sends the message as written for anyone but a person, and nothing without a message", async () => {
    await env.start({ input: { text: "Add KYC checks" }, startedBy: { kind: "automation" } });
    await env.start({ input: { text: "Add KYC checks" }, startedBy: { kind: "pm" } });
    expect(env.launched.map((i) => i?.text)).toEqual(["Add KYC checks", "Add KYC checks"]);
    const id = await env.start({});
    expect(env.launched[2]).toBeUndefined();
    expect(env.repo.find(id)?.startMeta?.context).toBeUndefined();
  });
});

describe("a project without a library", () => {
  it("sends the message exactly as written and records nothing", async () => {
    const bare = createSessionContextEnv({});
    try {
      const id = await bare.start({ input: { text: "Add KYC checks" } });
      expect(bare.launched[0]?.text).toBe("Add KYC checks");
      expect(bare.repo.find(id)?.startMeta?.context).toBeUndefined();
    } finally {
      await bare.close();
    }
  });
});
