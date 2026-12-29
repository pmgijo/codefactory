import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import { SANDBOX_TRUST_BUNDLE, SANDBOX_TRUST_EXTRA, SandboxTrust } from "@codefactory/contracts";
import { replaceFileSync } from "../../replace-file";

/**
 * The certificates sandboxes trust, kept in `<home>/sandbox-trust/` (`docs/remote-runners.md`
 * §5.2 "Corporate proxy"): `corporate.pem` (the confirmed authorities), `bundle.pem` (the public
 * roots plus those, for tools that take one bundle) and `trust.json` (what the person confirmed).
 * The folder is mounted read-only into each new sandbox. Certificates are public: nothing secret.
 */

const RECORD = "trust.json";

export function trustDir(home: string): string {
  return join(home, "sandbox-trust");
}

/** The trust in force, or null when there is none or its files are incomplete. */
export function readTrust(home: string): SandboxTrust | null {
  const dir = trustDir(home);
  if (!existsSync(join(dir, SANDBOX_TRUST_EXTRA)) || !existsSync(join(dir, SANDBOX_TRUST_BUNDLE))) {
    return null;
  }
  try {
    const parsed = SandboxTrust.safeParse(JSON.parse(readFileSync(join(dir, RECORD), "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, "utf8");
  replaceFileSync(tmp, file);
}

/** Keep confirmed certificates; the record goes last, so a half-written folder reads as none. */
export function writeTrust(home: string, trust: SandboxTrust, pems: readonly string[]): void {
  const dir = trustDir(home);
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, RECORD), { force: true });
  const extra = `${pems.map((p) => p.trim()).join("\n")}\n`;
  writeAtomic(join(dir, SANDBOX_TRUST_EXTRA), extra);
  writeAtomic(join(dir, SANDBOX_TRUST_BUNDLE), `${rootCertificates.join("\n")}\n${extra}`);
  writeAtomic(join(dir, RECORD), `${JSON.stringify(trust, null, 2)}\n`);
}

/** Stop trusting: new sandboxes get no certificates. */
export function removeTrust(home: string): void {
  rmSync(trustDir(home), { recursive: true, force: true });
}
