import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { SANDBOX_TRUST_HOST, type SandboxTrust } from "@codefactory/contracts";
import {
  type CapturedTrust,
  captureTrust,
  DockerBackend,
  parseProxy,
  readTrust,
  type SandboxProxy,
  SandboxTrustService,
  tcpListening,
  trustDir,
  writeTrust,
} from "@codefactory/server";
import { homeFromArgs } from "../launcher";
import { wslSetupScript } from "./script";
import {
  GCM_CANDIDATES,
  isPublicRegistry,
  mergeWslConfig,
  npmRegistry,
  parseWslList,
  pickDistro,
  proxyFromRegistry,
  wslPath,
  wslText,
} from "./wsl";

/**
 * `codefactory setup-machine` (`docs/windows-setup.md`): set up a Windows machine on a corporate
 * network for CodeFactory, WSL and Docker sandboxes, with no Windows admin rights. It finds the
 * proxy and Git Credential Manager, turns on WSL's mirrored networking, captures the proxy's
 * certificates and asks once whether to trust their issuers, configures git and the trust store in
 * WSL, can clone repositories into WSL's own filesystem, then checks it all. Each change is shown
 * before it is made, edited files are backed up first, and running it again changes nothing that
 * is already right. `--dry-run` only shows.
 */

const USAGE = `Usage: codefactory setup-machine [--distro <name>] [--clone <url>]... [--dry-run] [--home <dir>]

Sets up this Windows machine for CodeFactory on a corporate network: WSL networking, the proxy,
the proxy's certificates (you confirm who issued them), git sign-in through Windows, and a check.
Needs no admin rights; inside WSL, sudo is used once for the trust store.`;

const say = (line = "") => console.log(line);

function sh(command: string, args: string[]): string | null {
  try {
    return execFileSync(command, args, { stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
  } catch {
    return null;
  }
}

/** The proxy Windows uses: `HTTPS_PROXY`, then Internet Settings, then a local proxy on port 3128. */
async function findProxy(): Promise<SandboxProxy | undefined> {
  const env = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]
    .map((n) => process.env[n]?.trim())
    .find(Boolean);
  if (env) return parseProxy(env, "environment");
  const reg = sh("reg", [
    "query",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
  ]);
  const fromRegistry = reg ? proxyFromRegistry(reg) : null;
  if (fromRegistry) return parseProxy(fromRegistry, "setting");
  return (await tcpListening("127.0.0.1", 3128))
    ? parseProxy("http://127.0.0.1:3128", "default")
    : undefined;
}

async function ask(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
}

/** Show and make the `.wslconfig` change; true when WSL must restart for it. */
function wslConfigStep(dryRun: boolean): boolean {
  const file = join(homedir(), ".wslconfig");
  const current = existsSync(file) ? readFileSync(file, "utf8") : null;
  const next = mergeWslConfig(current);
  if (next === null) {
    say("    networkingMode=mirrored is already set.");
    return false;
  }
  say(
    `    ${file}: add networkingMode=mirrored under [wsl2], so WSL reaches the proxy on localhost.`,
  );
  if (dryRun) return false;
  if (current !== null) {
    const backup = `${file}.codefactory-backup-${stamp()}`;
    writeFileSync(backup, current);
    say(`    Backed up to ${backup}`);
  }
  writeFileSync(file, next);
  return true;
}

/** Capture the proxy's certificates and ask once; the trust in force afterwards, or null. */
async function certificateStep(
  home: string,
  proxy: SandboxProxy | undefined,
  dryRun: boolean,
): Promise<SandboxTrust | null> {
  let captured: CapturedTrust;
  try {
    captured = await captureTrust(SANDBOX_TRUST_HOST, proxy);
  } catch (error) {
    say(
      `    Couldn't read ${SANDBOX_TRUST_HOST}'s certificates: ${error instanceof Error ? error.message : String(error)}`,
    );
    return readTrust(home);
  }
  const { capture } = captured;
  if (!capture.inspected) {
    say("    HTTPS isn't inspected here: no certificates are needed.");
    return null;
  }
  const trusted = readTrust(home);
  const known = new Set(trusted?.certificates.map((c) => c.fingerprint256) ?? []);
  if (
    capture.certificates.length > 0 &&
    capture.certificates.every((c) => known.has(c.fingerprint256))
  ) {
    say("    The proxy's certificates are already trusted.");
    return trusted;
  }
  say(`    Your proxy inspects HTTPS. ${SANDBOX_TRUST_HOST} is signed by:`);
  for (const c of capture.certificates) {
    say(`      ${c.subject}`);
    say(`        issued by ${c.issuer}, until ${c.validTo}`);
    say(`        SHA-256 ${c.fingerprint256}`);
  }
  if (!capture.complete)
    say("    The chain doesn't reach a root certificate, so some tools may still refuse it.");
  if (capture.certificates.length === 0) return trusted;
  say("    Trusting them lets WSL and CodeFactory's sandboxes accept any certificate these issue.");
  if (dryRun) {
    say("    (Dry run: not asking, nothing trusted.)");
    return trusted;
  }
  if (!(await ask("    Trust these certificates?"))) {
    say("    Not trusted.");
    return trusted;
  }
  const trust: SandboxTrust = {
    host: capture.host,
    certificates: capture.certificates,
    trustedAt: new Date().toISOString(),
  };
  writeTrust(home, trust, captured.pems);
  // One file per certificate for Linux's trust store.
  const wsl = join(trustDir(home), "wsl");
  mkdirSync(wsl, { recursive: true });
  for (const [i, pem] of captured.pems.entries()) {
    writeFileSync(join(wsl, `${i + 1}.crt`), `${pem.trim()}\n`);
  }
  return trust;
}

/** The trusted certificates as one file each, as WSL sees them. */
function wslCertificates(home: string, trust: SandboxTrust | null): string[] {
  if (!trust) return [];
  const dir = join(trustDir(home), "wsl");
  return trust.certificates
    .map((_, i) => join(dir, `${i + 1}.crt`))
    .filter((file) => existsSync(file))
    .map(wslPath);
}

export async function setupMachineCommand(argv: string[]): Promise<number> {
  let values: { distro?: string; clone?: string[]; "dry-run"?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        distro: { type: "string" },
        clone: { type: "string", multiple: true },
        "dry-run": { type: "boolean" },
        home: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    say(USAGE);
    return 0;
  }
  if (process.platform !== "win32") {
    console.error("setup-machine sets up a Windows machine; run it in PowerShell on Windows.");
    return 1;
  }
  const dryRun = values["dry-run"] === true;
  const home = homeFromArgs(argv);

  say("==> WSL");
  const list = sh("wsl", ["-l", "-v"]);
  const distro = list ? pickDistro(parseWslList(wslText(list)), values.distro) : undefined;
  if (!distro) {
    say(
      "    No WSL 2 Linux distribution found. Install one (for example: wsl --install -d Ubuntu), then run this again.",
    );
    return 1;
  }
  say(`    Using ${distro.name} (WSL ${distro.version}).`);
  const restart = wslConfigStep(dryRun);

  say("\n==> Proxy");
  const proxy = await findProxy();
  say(
    proxy
      ? `    ${proxy.host} (${proxy.source === "environment" ? "HTTPS_PROXY" : proxy.source === "setting" ? "Windows Internet Settings" : "local proxy on port 3128"})`
      : "    None found: connections go direct.",
  );
  const wslProxy = proxy ? proxy.host.replace("127.0.0.1", "localhost") : null;

  say("\n==> Corporate certificates");
  const trust = await certificateStep(home, proxy, dryRun);

  say("\n==> Git Credential Manager");
  const gcm = GCM_CANDIDATES.find((p) => existsSync(p)) ?? null;
  say(gcm ? `    ${gcm}` : "    Not found (it comes with Git for Windows).");

  say("\n==> npm");
  const npmrc = join(homedir(), ".npmrc");
  const registry = existsSync(npmrc) ? npmRegistry(readFileSync(npmrc, "utf8")) : null;
  say(
    existsSync(npmrc)
      ? `    ${npmrc}${registry ? `, registry ${registry}` : ""} (copied into WSL if it has none; its sign-in isn't shown).`
      : "    No .npmrc on Windows.",
  );

  if (restart) {
    say(
      "\n==> Restarting WSL so mirrored networking takes effect (wsl --shutdown). Open WSL terminals close.",
    );
    spawnSync("wsl", ["--shutdown"], { stdio: "inherit" });
  }

  say(`\n==> Setting up ${distro.name}`);
  const script = wslSetupScript({
    proxy: wslProxy,
    certificates: wslCertificates(home, trust),
    credentialManager: gcm ? wslPath(gcm) : null,
    clone: values.clone ?? [],
    npmrc: existsSync(npmrc) ? wslPath(npmrc) : null,
    privateRegistry: registry !== null && !isPublicRegistry(registry),
    dryRun,
  });
  const scriptDir = join(home, "machine-setup");
  mkdirSync(scriptDir, { recursive: true });
  const scriptFile = join(scriptDir, "wsl-setup.sh");
  writeFileSync(scriptFile, script.replace(/\r\n/g, "\n"));
  const wslRun = spawnSync("wsl", ["-d", distro.name, "--", "bash", wslPath(scriptFile)], {
    stdio: "inherit",
  });
  let failed = wslRun.status !== 0;

  say("\n==> Docker sandboxes");
  const check = await new SandboxTrustService({
    home,
    settings: () => ({ enabled: true, proxy: proxy?.host ?? null }),
    checkHttps: (o) => new DockerBackend({ home }).checkHttps(o),
  })
    .check()
    .catch((error: unknown) => ({
      ok: false,
      steps: [{ name: "Check", ok: false, detail: String(error) }],
    }));
  for (const step of check.steps) {
    say(`    ${step.ok ? "OK  " : "FAIL"}  ${step.name}: ${step.detail}`);
    if ("fix" in step && step.fix) say(`          ${step.fix}`);
  }
  failed ||= !check.ok;
  say(failed ? "\nSome steps failed: see above. Running this again is safe." : "\nAll set.");
  return failed ? 1 : 0;
}
