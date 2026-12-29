import type { StudioParityItem } from "@codefactory/contracts";
import { cn } from "@/lib/utils";

/** How a set of values was traced from the old app to the new one, for a difference's detail. */

const ref = (r: StudioParityItem["legacy"]) => (r ? `${r.path}${r.line ? `:${r.line}` : ""}` : "");

/** Each of the old app's values, what stands for it now, and what an unchanged system is sent. */
export function ValueTraces({ item }: { item: StudioParityItem }) {
  const sends = item.contractId !== "";
  const cell = (v: string | null, none: string) =>
    v === null ? (
      <span className="font-sans text-muted-foreground">{none}</span>
    ) : (
      <span className="whitespace-nowrap">{v}</span>
    );
  return (
    <table className="w-full text-left text-2xs" data-testid="studio-value-traces">
      <thead className="text-muted-foreground">
        <tr className="border-b border-border/60">
          <th className="py-1 pr-3 font-normal">Old app</th>
          <th className="py-1 pr-3 font-normal">New app</th>
          {sends && <th className="py-1 pr-3 font-normal">Sent to {item.system}</th>}
          <th className="py-1 pr-3 font-normal">Where</th>
          <th className="py-1 font-normal">
            <span className="sr-only">Result</span>
          </th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {item.values.map((v) => (
          <tr key={`${v.legacy}|${v.current}|${v.sent}`} className="border-b border-border/40">
            <td className="py-1 pr-3">{cell(v.legacy, "new")}</td>
            <td className="py-1 pr-3">{cell(v.current, "nothing")}</td>
            {sends && <td className="py-1 pr-3">{cell(v.sent, "not converted")}</td>}
            <td
              className="w-full max-w-0 truncate py-1 pr-3 text-muted-foreground"
              title={ref(v.at)}
            >
              {ref(v.at).split("/").at(-1)}
            </td>
            <td className={cn("py-1 font-sans", v.ok ? "text-status-done" : "text-status-failed")}>
              {v.ok ? "OK" : "Fix"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
