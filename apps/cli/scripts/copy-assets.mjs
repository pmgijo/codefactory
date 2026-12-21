// Copies runtime assets next to the bundle: drizzle migrations, automation templates, the
// context similarity model (shipped, never downloaded), the prebuilt web UI, the Dockerfile
// the Docker backend builds the runner image from and the Windows tray script.
import { cpSync, existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const assets = [
  ["../server/drizzle", "dist/drizzle"],
  ["../server/templates", "dist/templates"],
  ["../server/models", "dist/models"],
  ["../server/voice", "dist/voice"],
  ["../web/dist", "dist/web"],
  ["docker", "dist/docker"],
  ["../../scripts/windows/codefactory-tray.ps1", "dist/codefactory-tray.ps1"],
];
for (const [from, to] of assets) {
  const src = resolve(root, from);
  if (!existsSync(src)) throw new Error(`Missing ${src}; build the workspace first`);
  rmSync(resolve(root, to), { recursive: true, force: true });
  cpSync(src, resolve(root, to), { recursive: true });
}
console.log("copied drizzle migrations, automation templates, web assets and the Dockerfile");
