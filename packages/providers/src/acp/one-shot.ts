import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { GatewayConfig } from "@codefactory/contracts";
import type { ResolvedCommand } from "../util/exec";
import { DEFAULT_MODEL_ID, explicitModel } from "../util/model";
import { type OneShotRequest, oneShotSignal, type UtilityModel } from "../utility";
import { blockText } from "./items";
import { startAgent } from "./process";
import type { AcpPromptResult, AcpSessionNotification } from "./protocol";
import { AcpRpcError, METHOD_NOT_FOUND } from "./rpc";
import { openOrLoad, setModel } from "./setup";

/** How an ACP CLI is started for a one-shot. */
export interface AcpOneShotSpec {
  providerId: string;
  label: string;
  args: readonly string[];
  executable: () => Promise<ResolvedCommand>;
  /** Variables that point the CLI at a gateway, for a CLI that can use one. */
  gatewayEnv?: (gateway: GatewayConfig) => Record<string, string>;
}

/**
 * One-shot call on an ACP agent for the utility model (§7.4): its server starts in an empty
 * scratch folder, opens one session with no MCP servers, answers one prompt and stops. Every
 * permission the agent asks for is refused, so it can only reply with text.
 */
export class AcpUtilityModel implements UtilityModel {
  readonly providerId: string;
  readonly defaultModel = DEFAULT_MODEL_ID;

  constructor(private readonly spec: AcpOneShotSpec) {
    this.providerId = spec.providerId;
  }

  async runOneShot(request: OneShotRequest): Promise<string> {
    const exe = await this.spec.executable();
    const { signal, dispose } = oneShotSignal(request);
    const dir = mkdtempSync(path.join(tmpdir(), `codefactory-${this.spec.providerId}-oneshot-`));
    let text = "";
    // Only the reply to the prompt is the answer: what the agent says while starting (a notice
    // about a connector, say) comes before the prompt is sent, and is left out.
    let prompting = false;
    let started: Awaited<ReturnType<typeof startAgent>> | undefined;
    try {
      const env =
        request.gateway && this.spec.gatewayEnv ? this.spec.gatewayEnv(request.gateway) : undefined;
      const starting = startAgent(
        exe,
        {
          onNotification: (message) => {
            if (message.method !== "session/update" || !prompting) return;
            const update = (message.params as AcpSessionNotification | undefined)?.update;
            if (update?.sessionUpdate !== "agent_message_chunk") return;
            text += blockText((update as { content?: never }).content);
          },
          onRequest: async (message) => {
            if (message.method === "session/request_permission") {
              return { outcome: { outcome: "cancelled" } };
            }
            throw new AcpRpcError(METHOD_NOT_FOUND, "not supported");
          },
          onExit: () => {},
        },
        {
          args: this.spec.args,
          label: this.spec.label,
          cwd: dir,
          ...(env ? { env } : {}),
          timeoutMs: request.timeoutMs ?? 60_000,
        },
      );
      // Stopped while starting: the agent is closed once it is up, so no process is left behind.
      // This runs before `started` is set below, so it asks whether the call was stopped, never
      // whether `started` is set yet: that closed every one-shot the moment its agent was up.
      starting.then(
        (s) => {
          if (signal.aborted) void s.rpc.close().catch(() => undefined);
        },
        () => undefined,
      );
      started = await untilAborted(starting, signal);
      const { rpc } = started;
      const opened = await untilAborted(
        openOrLoad(rpc, { cwd: dir, mcpServers: [], canLoad: false, label: this.spec.label }),
        signal,
      );
      const model = explicitModel(request.model);
      if (model) await setModel(rpc, opened.sessionId, opened.setup, model).catch(() => undefined);
      const prompt = request.system ? `${request.system}\n\n${request.prompt}` : request.prompt;
      prompting = true;
      const result = await untilAborted(
        rpc.request<AcpPromptResult>("session/prompt", {
          sessionId: opened.sessionId,
          prompt: [{ type: "text", text: prompt }],
        }),
        signal,
      );
      if (result?.stopReason === "refusal") {
        throw new Error(`Utility model failed: ${this.spec.label} refused the request`);
      }
      return text.trim();
    } finally {
      dispose();
      await started?.rpc.close().catch(() => undefined);
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** `work`, or the signal's reason once it fires first. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
