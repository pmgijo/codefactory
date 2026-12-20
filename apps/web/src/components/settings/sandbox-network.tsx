import type { SandboxCheckResponse, SandboxTrustCapture } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useClient } from "@/lib/api";
import { SandboxAgentsSettings } from "./sandbox-agents";
import { SandboxPoolSettings } from "./sandbox-pool";
import { SettingRow, useSettings } from "./settings-ui";

const TRUST_KEY = ["sandbox-trust"] as const;

/**
 * Docker sandboxes on a corporate network (`docs/remote-runners.md` §5.2 "Corporate proxy"): the
 * proxy containers go through, the certificates of a proxy that inspects HTTPS (captured, shown,
 * trusted only on the person's confirmation) and a check that a container can reach GitHub.
 */
export function SandboxNetworkSettings() {
  return (
    <>
      <ProxyRow />
      <TrustRow />
      <CheckRow />
      <SandboxAgentsSettings />
      <SandboxPoolSettings />
    </>
  );
}

function ProxyRow() {
  const { settings, update } = useSettings();
  const saved = settings.sandboxes.proxy ?? "";
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const save = () => {
    const next = value.trim();
    if (next !== saved) update({ sandboxes: { proxy: next || null } });
  };
  return (
    <SettingRow
      label="Sandbox proxy"
      help="Where restricted sandboxes reach out, as this machine sees it. Empty: this machine's HTTPS_PROXY, or on Windows a local proxy on 127.0.0.1:3128 when one is running."
    >
      <Input
        aria-label="Sandbox proxy"
        className="h-8 w-56 font-mono text-xs"
        placeholder="http://127.0.0.1:3128"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
        }}
      />
    </SettingRow>
  );
}

function TrustRow() {
  const client = useClient();
  const queryClient = useQueryClient();
  const trust = useQuery({ queryKey: TRUST_KEY, queryFn: () => client.sandboxTrust() });
  const [capture, setCapture] = useState<SandboxTrustCapture | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: TRUST_KEY });
  const fail = (title: string) => (e: Error) => toast.error(title, { description: e.message });
  const capturing = useMutation({
    mutationFn: () => client.captureSandboxTrust(),
    onSuccess: setCapture,
    onError: fail("Couldn't capture the certificates"),
  });
  const trusting = useMutation({
    mutationFn: (fingerprints: string[]) => client.trustSandboxCertificates(fingerprints),
    onSuccess: () => {
      setCapture(null);
      refresh();
      toast.success("Certificates trusted", { description: "New sandboxes get them." });
    },
    onError: fail("Couldn't trust the certificates"),
  });
  const removing = useMutation({
    mutationFn: () => client.untrustSandboxCertificates(),
    onSuccess: refresh,
    onError: fail("Couldn't remove the certificates"),
  });
  const current = trust.data?.trust ?? null;
  return (
    <SettingRow
      label="Corporate certificates"
      help={
        current
          ? `New sandboxes trust ${current.certificates.length} certificate${current.certificates.length === 1 ? "" : "s"}: ${current.certificates.map((c) => c.subject).join("; ")}.`
          : "For a network whose proxy inspects HTTPS. Capture reads the certificates the proxy presents for github.com, and you check who issued them before sandboxes trust them."
      }
    >
      <div className="flex max-w-md flex-col items-end gap-2">
        <div className="flex gap-1.5">
          {current && (
            <Button
              size="xs"
              variant="ghost"
              disabled={removing.isPending}
              onClick={() => removing.mutate()}
            >
              Remove
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={capturing.isPending}
            onClick={() => capturing.mutate()}
          >
            {capturing.isPending && <Loader2 className="animate-spin" />}
            Capture
          </Button>
        </div>
        {capture && (
          <CaptureReview
            capture={capture}
            pending={trusting.isPending}
            onTrust={() => trusting.mutate(capture.certificates.map((c) => c.fingerprint256))}
            onCancel={() => setCapture(null)}
          />
        )}
      </div>
    </SettingRow>
  );
}

/** What a capture found, for the person to check before trusting it. */
function CaptureReview({
  capture,
  pending,
  onTrust,
  onCancel,
}: {
  capture: SandboxTrustCapture;
  pending: boolean;
  onTrust: () => void;
  onCancel: () => void;
}) {
  if (!capture.inspected) {
    return (
      <p className="text-3xs text-muted-foreground">
        HTTPS to {capture.host} isn&apos;t inspected here: sandboxes need no extra certificates.
      </p>
    );
  }
  return (
    <div
      className="w-full rounded-md border border-border p-2 text-3xs"
      data-testid="sandbox-trust-capture"
    >
      <p className="mb-1 text-muted-foreground">
        {capture.proxy ? `Through ${capture.proxy}, ` : ""}
        {capture.host} is signed by these authorities. Trust them only if you know them: sandboxes
        will accept any certificate they issue.
      </p>
      <ul className="space-y-1">
        {capture.certificates.map((c) => (
          <li key={c.fingerprint256}>
            <span className="block text-foreground">{c.subject}</span>
            <span className="block text-muted-foreground">
              Issued by {c.issuer} · until {c.validTo}
            </span>
            <span className="block break-all font-mono text-muted-foreground/80">
              {c.fingerprint256}
            </span>
          </li>
        ))}
      </ul>
      {!capture.complete && (
        <p className="mt-1 text-status-waiting">
          The chain doesn&apos;t reach a root certificate, so some tools may still refuse it.
        </p>
      )}
      <div className="mt-2 flex justify-end gap-1.5">
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="xs" disabled={pending || capture.certificates.length === 0} onClick={onTrust}>
          Trust these
        </Button>
      </div>
    </div>
  );
}

function CheckRow() {
  const client = useClient();
  const [result, setResult] = useState<SandboxCheckResponse | null>(null);
  const check = useMutation({
    mutationFn: () => client.checkSandboxNetwork(),
    onSuccess: setResult,
    onError: (e: Error) => toast.error("Couldn't run the check", { description: e.message }),
  });
  return (
    <SettingRow
      label="Check sandbox network"
      help="Tests HTTPS to github.com through the proxy, from this machine and from a container, with the trusted certificates."
    >
      <div className="flex max-w-md flex-col items-end gap-2">
        <Button
          size="xs"
          variant="outline"
          disabled={check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending && <Loader2 className="animate-spin" />}
          Check
        </Button>
        {result && (
          <ul className="w-full space-y-1 text-3xs" data-testid="sandbox-check">
            {result.steps.map((step) => (
              <li key={step.name} className="flex gap-1.5">
                {step.ok ? (
                  <CheckCircle2
                    className="mt-px size-3 shrink-0 text-status-done"
                    aria-label="Passed"
                  />
                ) : (
                  <XCircle className="mt-px size-3 shrink-0 text-destructive" aria-label="Failed" />
                )}
                <span>
                  <span className="font-medium">{step.name}:</span> {step.detail}
                  {step.fix && <span className="block text-muted-foreground">{step.fix}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SettingRow>
  );
}
