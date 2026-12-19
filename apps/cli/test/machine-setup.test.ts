import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { helperValue, wslSetupScript } from "../src/machine-setup/script";
import {
  isPublicRegistry,
  mergeWslConfig,
  npmRegistry,
  parseWslList,
  pickDistro,
  proxyFromRegistry,
  wslPath,
  wslText,
} from "../src/machine-setup/wsl";

/** `codefactory setup-machine` (`docs/windows-setup.md`): the parts that run anywhere. */

describe("the Windows side", () => {
  it("reads wsl -l -v, in UTF-16 too, and picks the Linux distribution", () => {
    const text =
      "  NAME              STATE           VERSION\r\n* Ubuntu            Running         2\r\n  docker-desktop    Running         2\r\n";
    const raw = Buffer.from(text, "utf16le");
    const distros = parseWslList(wslText(raw));
    expect(distros.map((d) => d.name)).toEqual(["Ubuntu", "docker-desktop"]);
    expect(pickDistro(distros)?.name).toBe("Ubuntu");
    expect(pickDistro(distros, "docker-desktop")).toBeUndefined();
    expect(
      pickDistro(
        parseWslList(
          text.replace("* Ubuntu", "  Ubuntu").replace("  docker-desktop", "* docker-desktop"),
        ),
      )?.name,
    ).toBe("Ubuntu");
  });

  it("merges mirrored networking into .wslconfig, keeping everything else", () => {
    expect(mergeWslConfig(null)).toBe("[wsl2]\nnetworkingMode=mirrored\n");
    expect(mergeWslConfig("[wsl2]\r\n")).toBe("[wsl2]\r\nnetworkingMode=mirrored\r\n");
    expect(mergeWslConfig("[wsl2]\nmemory=8GB\n[experimental]\nx=1\n")).toBe(
      "[wsl2]\nnetworkingMode=mirrored\nmemory=8GB\n[experimental]\nx=1\n",
    );
    expect(mergeWslConfig("[wsl2]\nnetworkingMode=NAT\n")).toBe(
      "[wsl2]\nnetworkingMode=mirrored\n",
    );
    expect(mergeWslConfig("[wsl2]\nnetworkingMode=mirrored\n")).toBeNull();
    expect(mergeWslConfig("[boot]\nsystemd=true")).toBe(
      "[boot]\nsystemd=true\n\n[wsl2]\nnetworkingMode=mirrored\n",
    );
  });

  it("reads Windows' proxy setting", () => {
    const on =
      "    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:3128\r\n";
    expect(proxyFromRegistry(on)).toBe("http://127.0.0.1:3128");
    expect(proxyFromRegistry(on.replace("0x1", "0x0"))).toBeNull();
    expect(proxyFromRegistry(on.replace("127.0.0.1:3128", "http=p:80;https=p:8443"))).toBe(
      "http://p:8443",
    );
  });

  it("turns Windows paths into WSL paths", () => {
    expect(wslPath("C:\\Program Files\\Git\\mingw64\\bin\\git-credential-manager.exe")).toBe(
      "/mnt/c/Program Files/Git/mingw64/bin/git-credential-manager.exe",
    );
    expect(helperValue("/mnt/c/Program Files/x.exe")).toBe("/mnt/c/Program\\ Files/x.exe");
  });
});

describe("the WSL script", () => {
  const script = wslSetupScript({
    proxy: "http://localhost:3128",
    certificates: ["/mnt/c/Users/me/.codefactory/sandbox-trust/wsl/1.crt"],
    credentialManager: "/mnt/c/Program Files/Git/mingw64/bin/git-credential-manager.exe",
    clone: ["https://github.com/acme/app.git"],
    npmrc: "/mnt/c/Users/me/.npmrc",
    privateRegistry: true,
    dryRun: true,
  });

  it("does each manual step, guarded so it runs again safely, and says why it needs sudo", () => {
    expect(script).toContain("set_git http.proxy 'http://localhost:3128'");
    expect(script).toContain("update-ca-certificates");
    expect(script).toMatch(/needs sudo/);
    expect(script).toContain(
      "credential.helper '/mnt/c/Program\\ Files/Git/mingw64/bin/git-credential-manager.exe'",
    );
    expect(script).toContain("git clone");
    expect(script).toContain(".codefactory-backup-");
    expect(script).toContain("git ls-remote https://github.com/git/git HEAD");
    expect(script).toContain("set_npm https-proxy 'http://localhost:3128'");
    expect(script).toContain('set_npm prefix "$HOME/.local"');
    expect(script).toContain("NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt");
    expect(script).toContain("corepack disable");
    expect(script).toMatch(/Its contents aren't shown/);
  });

  it("reads only the registry address from an .npmrc", () => {
    const npmrc =
      "registry=https://mirror.example.com/api/npm/npm/\n//mirror.example.com/:_authToken=secret\nprefix=C:\\dev\\npm\n";
    expect(npmRegistry(npmrc)).toBe("https://mirror.example.com/api/npm/npm/");
    expect(isPublicRegistry("https://registry.npmjs.org/")).toBe(true);
    expect(isPublicRegistry("https://mirror.example.com/api/npm/npm/")).toBe(false);
  });

  const bash = spawnSync("bash", ["--version"]).status === 0;
  it.runIf(bash)("is valid bash and changes nothing in a dry run", () => {
    const dir = mkdtempSync(join(tmpdir(), "codefactory-setup-"));
    try {
      const file = join(dir, "setup.sh");
      writeFileSync(file, script);
      expect(spawnSync("bash", ["-n", file]).status).toBe(0);
      // No checks reach the network here: only the parts before them.
      const head = script.slice(0, script.indexOf('step "Checks"'));
      writeFileSync(file, `${head}\nexit "$FAILED"\n`);
      // A fake npm whose prefix is a Windows path, as a copied .npmrc leaves it.
      const bin = join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "npm"),
        '#!/bin/sh\nif [ "$1 $2 $3" = "config get prefix" ]; then echo "C:\\dev\\npm"; fi\n',
        { mode: 0o755 },
      );
      const env = { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}` };
      const run = spawnSync("bash", [file], { env, encoding: "utf8" });
      expect(run.stdout).toContain("prefix is a Windows path");
      expect(run.stdout).toContain(`$ npm config set prefix ${dir}/.local`);
      expect(run.stdout).toContain("$ git config --global http.proxy http://localhost:3128");
      expect(run.stdout).toContain("$ sudo update-ca-certificates");
      expect(
        spawnSync("bash", ["-c", "git config --global --get http.proxy"], {
          env: { ...process.env, HOME: dir },
        }).status,
      ).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
