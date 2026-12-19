import type { SandboxCheckStep, SandboxTrust } from "@codefactory/contracts";
import type { ExecResult } from "../../services/exec";
import { type SandboxProxy, tcpListening } from "../egress";
import { type CapturedTrust, proxyAddress } from "./capture";

/**
 * The sandbox network check (`docs/remote-runners.md` §5.2 "Corporate proxy"): the proxy from
 * this machine, whether HTTPS is inspected and the certificates trusted, then one HTTPS request
 * from a container, as a sandbox makes it. Each failure says what to do.
 */

export interface CheckInput {
  host: string;
  proxy: SandboxProxy | undefined;
  trusted: SandboxTrust | null;
  trustDir: string | undefined;
  capture: (host: string, proxy: SandboxProxy | undefined) => Promise<CapturedTrust>;
  listening?: ((host: string, port: number) => Promise<boolean>) | undefined;
  checkHttps?:
    | ((opts: { url: string; proxy?: string; trustDir?: string }) => Promise<ExecResult>)
    | undefined;
}

const TRUST_FIX =
  "Capture the certificates under Settings > Docker sandboxes, check who issued them, and trust them.";

export async function checkSteps(input: CheckInput): Promise<SandboxCheckStep[]> {
  const steps: SandboxCheckStep[] = [];
  const { proxy } = input;
  if (proxy) {
    const { hostname, port } = proxyAddress(proxy.host);
    const ok = await (input.listening ?? tcpListening)(hostname, port);
    steps.push(
      ok
        ? { name: "Proxy", ok, detail: `${proxy.host} (${sourceText(proxy)}) accepts connections.` }
        : {
            name: "Proxy",
            ok,
            detail: `Nothing answers at ${proxy.host} (${sourceText(proxy)}).`,
            fix: "Start the proxy, or set Sandbox proxy to the address it listens on.",
          },
    );
    if (!ok) return steps;
  } else {
    steps.push({
      name: "Proxy",
      ok: true,
      detail: "No proxy set or found: sandboxes connect directly.",
    });
  }
  steps.push(await certificateStep(input));
  steps.push(await containerStep(input));
  return steps;
}

function sourceText(proxy: SandboxProxy): string {
  return proxy.source === "setting"
    ? "from the settings"
    : proxy.source === "environment"
      ? "from this machine's HTTPS_PROXY"
      : "found on this machine";
}

async function certificateStep(input: CheckInput): Promise<SandboxCheckStep> {
  const name = "Certificates";
  let captured: CapturedTrust;
  try {
    captured = await input.capture(input.host, input.proxy);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      name,
      ok: false,
      detail: `Couldn't reach ${input.host} from this machine: ${message}`,
      ...(/\b407\b/.test(message)
        ? {
            fix: "The proxy wants a sign-in for this request. Sandboxes need a proxy that signs in for them, such as a local authentication proxy.",
          }
        : {}),
    };
  }
  const { capture } = captured;
  if (!capture.inspected) {
    return { name, ok: true, detail: "HTTPS isn't inspected: no extra certificates are needed." };
  }
  const issuer =
    capture.certificates.at(-1)?.subject ??
    capture.certificates[0]?.issuer ??
    "an unknown authority";
  const trusted = new Set(input.trusted?.certificates.map((c) => c.fingerprint256) ?? []);
  const covered =
    capture.certificates.length > 0 &&
    capture.certificates.every((c) => trusted.has(c.fingerprint256));
  return covered
    ? { name, ok: true, detail: `HTTPS is inspected by ${issuer}, which sandboxes trust.` }
    : {
        name,
        ok: false,
        detail: `HTTPS is inspected by ${issuer}, which sandboxes don't trust${input.trusted ? " (the trusted certificates are different)" : " yet"}.`,
        fix: TRUST_FIX,
      };
}

async function containerStep(input: CheckInput): Promise<SandboxCheckStep> {
  const name = "From a container";
  if (!input.checkHttps) {
    return {
      name,
      ok: false,
      detail: "Docker isn't available here.",
      fix: "Start Docker Desktop, then check again.",
    };
  }
  let result: ExecResult;
  try {
    result = await input.checkHttps({
      url: `https://${input.host}`,
      ...(input.proxy ? { proxy: input.proxy.container } : {}),
      ...(input.trustDir ? { trustDir: input.trustDir } : {}),
    });
  } catch (error) {
    return {
      name,
      ok: false,
      detail: `Couldn't start a container: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Check that Docker is running and can build the runner image.",
    };
  }
  const line = `${result.stdout}`
    .split("\n")
    .find((l) => /^(HTTP|ERROR) /.test(l.trim()))
    ?.trim();
  if (line?.startsWith("HTTP ")) {
    return { name, ok: true, detail: `A container reached https://${input.host} (${line}).` };
  }
  if (!line) {
    const why =
      (result.stderr || result.stdout).trim().split("\n")[0] || `exit code ${result.code}`;
    return {
      name,
      ok: false,
      detail: `The check container didn't run: ${why}`,
      fix: "Check that Docker is running and can build the runner image.",
    };
  }
  return {
    name,
    ok: false,
    detail: `A container couldn't reach https://${input.host}: ${line.slice(6)}`,
    ...explain(line, input),
  };
}

/** What to do about a container's HTTPS error. */
export function explain(
  line: string,
  input: Pick<CheckInput, "proxy" | "trustDir">,
): { fix?: string } {
  if (/self[- ]signed|local issuer|UNABLE_TO_VERIFY|SELF_SIGNED|CERT_/i.test(line)) {
    return {
      fix: input.trustDir
        ? "The trusted certificates don't cover this chain: capture them again and trust what the capture shows."
        : TRUST_FIX,
    };
  }
  if (/ECONNREFUSED/.test(line) && input.proxy?.container.includes("host.docker.internal")) {
    return {
      fix: "The proxy answers on this machine but not from containers. It probably listens only on 127.0.0.1: have it listen on all addresses (for example 0.0.0.0:3128), or set Sandbox proxy to an address containers can reach.",
    };
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(line)) {
    return {
      fix: input.proxy
        ? "The proxy's name doesn't resolve inside containers: set Sandbox proxy to an address they can resolve."
        : "Containers can't resolve names directly on this network: set Sandbox proxy to your proxy's address.",
    };
  }
  if (/\b407\b/.test(line)) {
    return {
      fix: "The proxy wants a sign-in. Sandboxes need a proxy that signs in for them, such as a local authentication proxy.",
    };
  }
  if (/ETIMEDOUT|timeout|aborted/i.test(line)) {
    return {
      fix: input.proxy
        ? "The request timed out: check that the proxy lets containers through."
        : "The request timed out: this network may need a proxy. Set Sandbox proxy.",
    };
  }
  return {};
}
