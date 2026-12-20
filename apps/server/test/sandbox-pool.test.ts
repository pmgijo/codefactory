import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type SandboxRef, type SandboxSpec, sandboxRefFor } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecutionBackend } from "../src/execution/backend";
import { type PoolShape, SandboxPool, shapeKey } from "../src/execution/pool";

const OPEN: PoolShape = { image: "codefactory-runner:1", cpus: 2, memoryMb: 4096, fake: true };
const RESTRICTED: PoolShape = { ...OPEN, network: "restricted", allowHosts: ["github.com"] };

/** A Docker backend that records what it was asked, every sandbox running until removed. */
function fakeDocker(left: { container: string; recordId: string }[] = []) {
  const calls: string[] = [];
  const running = new Set<string>(left.map((l) => l.container));
  const docker = {
    id: "docker",
    async provision(spec: SandboxSpec): Promise<SandboxRef> {
      calls.push(`provision ${spec.sessionId}`);
      const ref = sandboxRefFor(`codefactory-${spec.recordId}`);
      running.add(ref.container);
      return ref;
    },
    async state(ref: SandboxRef) {
      return running.has(ref.container) ? "running" : null;
    },
    async remove(ref: SandboxRef) {
      calls.push(`remove ${ref.container}`);
      running.delete(ref.container);
    },
    async list() {
      calls.push("list");
      return left.map((l) => ({
        container: l.container,
        volume: null,
        sessionId: "pool",
        projectId: "pool",
        recordId: l.recordId,
        version: "1",
        state: "running" as const,
      }));
    },
    async prepare() {
      return { image: OPEN.image };
    },
  } as unknown as ExecutionBackend;
  return { docker, calls, running };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cf-pool-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function pool(
  docker: ExecutionBackend,
  settings: { warmPool: boolean; warmPoolSize?: number; enabled?: boolean },
  taken: (id: string) => boolean = () => false,
) {
  const s = { enabled: true, warmPoolSize: 2, ...settings };
  return {
    pool: new SandboxPool({
      docker,
      settings: () => s,
      shapeFile: join(dir, "sandbox-pool.json"),
      taken,
    }),
    s,
  };
}

describe("keep sandboxes ready", () => {
  it("does nothing at all while it is off", async () => {
    const { docker, calls } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: false });
    expect(await p.take(OPEN)).toBeUndefined();
    p.want(OPEN);
    await p.start(async () => OPEN.image);
    await flush();
    expect(calls).toEqual([]);
    expect(p.status()).toMatchObject({ enabled: false, size: 0, ready: 0, starting: 0 });
  });

  it("does nothing while the sandbox kill switch is off", async () => {
    const { docker, calls } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: true, enabled: false });
    p.want(OPEN);
    await flush();
    expect(calls).toEqual([]);
  });

  it("keeps its size of the last shape, and a session takes one of the same shape", async () => {
    const { docker, calls } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: true });
    p.want(OPEN);
    await flush();
    expect(p.status()).toMatchObject({ ready: 2, starting: 0, shaped: true });
    expect(calls.filter((c) => c.startsWith("provision"))).toEqual([
      "provision pool",
      "provision pool",
    ]);
    const warm = await p.take(OPEN);
    expect(warm?.recordId).toMatch(/^pool-/);
    expect(p.status().ready).toBe(1);
    p.want(OPEN);
    await flush();
    expect(p.status().ready).toBe(2);
  });

  it("never hands a sandbox of another shape, and replaces the old shape's", async () => {
    const { docker, calls } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: true, warmPoolSize: 1 });
    p.want(OPEN);
    await flush();
    expect(await p.take(RESTRICTED)).toBeUndefined();
    p.want(RESTRICTED);
    await flush();
    expect(calls.filter((c) => c.startsWith("remove"))).toHaveLength(1);
    expect(await p.take(OPEN)).toBeUndefined();
    expect(await p.take(RESTRICTED)).toBeDefined();
  });

  it("skips and removes a ready sandbox that stopped", async () => {
    const { docker, running } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: true, warmPoolSize: 1 });
    p.want(OPEN);
    await flush();
    running.clear();
    expect(await p.take(OPEN)).toBeUndefined();
  });

  it("removes ready sandboxes when it is turned off or made smaller", async () => {
    const { docker, calls } = fakeDocker();
    const { pool: p, s } = pool(docker, { warmPool: true });
    p.want(OPEN);
    await flush();
    s.warmPoolSize = 1;
    p.fill();
    await flush();
    expect(p.status().ready).toBe(1);
    s.warmPool = false;
    p.fill();
    await flush();
    expect(p.status().ready).toBe(0);
    expect(calls.filter((c) => c.startsWith("remove"))).toHaveLength(2);
  });

  it("at start, removes idle sandboxes left from before but never a session's", async () => {
    writeFileSync(join(dir, "sandbox-pool.json"), JSON.stringify(OPEN));
    const { docker, calls } = fakeDocker([
      { container: "codefactory-pool-aaaa", recordId: "pool-aaaa" },
      { container: "codefactory-pool-bbbb", recordId: "pool-bbbb" },
      { container: "codefactory-12345678-abcdef", recordId: "12345678-abcdef" },
    ]);
    const { pool: p } = pool(docker, { warmPool: false }, (id) => id === "pool-bbbb");
    await p.start(async () => OPEN.image);
    expect(calls).toEqual(["list", "remove codefactory-pool-aaaa"]);
  });

  it("fills again at start with the saved shape on this version's image", async () => {
    writeFileSync(join(dir, "sandbox-pool.json"), JSON.stringify({ ...OPEN, image: "old:0" }));
    const { docker } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: true });
    await p.start(async () => "codefactory-runner:2");
    await flush();
    expect(p.status().ready).toBe(2);
    expect(await p.take({ ...OPEN, image: "codefactory-runner:2" })).toBeDefined();
  });

  it("removes every ready sandbox when the server stops", async () => {
    const { docker } = fakeDocker();
    const { pool: p } = pool(docker, { warmPool: true });
    p.want(OPEN);
    await flush();
    await p.stop();
    p.want(OPEN);
    await flush();
    expect(p.status()).toMatchObject({ ready: 0, starting: 0 });
  });

  it("treats the allow-list in any order as the same shape", () => {
    expect(shapeKey({ ...RESTRICTED, allowHosts: ["a.com", "b.com"] })).toBe(
      shapeKey({ ...RESTRICTED, allowHosts: ["b.com", "a.com"] }),
    );
    expect(shapeKey(OPEN)).not.toBe(shapeKey(RESTRICTED));
  });
});
