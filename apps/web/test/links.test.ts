import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createMemoryHistory } from "@tanstack/react-router";
import { expect, it } from "vitest";
import { router } from "@/router";

const src = resolve(import.meta.dirname, "../src");

it("links only to pages that exist", () => {
  const pages = new Set(Object.keys(router.routesByPath));
  const broken = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) =>
      [...readFileSync(join(src, f), "utf8").matchAll(/\bto[:=]\s*\{?\s*"(\/[^"]*)"/g)]
        .filter((m) => !pages.has(m[1] ?? ""))
        .map((m) => `${f}: ${m[1]}`),
    );
  expect(broken).toEqual([]);
});

it("leads the factory's older address to the project's Factory tab", async () => {
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: ["/projects/p1/factory"] }),
  });
  await router.load();
  expect(router.state.location.href).toBe("/projects/p1?tab=factory");
});
