import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [destination, version] = process.argv.slice(2);
if (!destination || !/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  throw new Error("Usage: node scripts/pack-internal.mjs <empty-directory> <version>");
}
const source = resolve(import.meta.dirname, "../apps/cli");
const maps = readdirSync(resolve(source, "dist"), { recursive: true }).filter((f) =>
  String(f).endsWith(".map"),
);
if (maps.length > 0) {
  throw new Error(
    `dist holds source maps (${maps.slice(0, 3).join(", ")}); rebuild before packing`,
  );
}
const target = resolve(destination);
mkdirSync(target, { recursive: false });
const pkg = JSON.parse(readFileSync(resolve(source, "package.json"), "utf8"));
pkg.version = version;
delete pkg.scripts;
delete pkg.devDependencies;
writeFileSync(resolve(target, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
for (const name of ["dist", "LICENSE"]) {
  cpSync(resolve(source, name), resolve(target, name), { recursive: true });
}
cpSync(resolve(import.meta.dirname, "../README.md"), resolve(target, "README.md"));
console.log(`Prepared codefactory@${version} in ${target}`);
