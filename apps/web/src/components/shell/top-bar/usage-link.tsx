import { ChartColumnBig } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useBudgets } from "@/components/usage/api";
import { shownBudgets } from "@/components/usage/budget-format";
import {
  BudgetMeterDetails,
  meterLabel,
  TopBarBudgetMeters,
} from "@/components/usage/budget-meter";
import { TodaySpend } from "@/components/usage/today-spend";
import { BarLink } from "./bar-link";

/**
 * The top bar's Usage link. With provider budgets it carries a meter per provider (details on
 * hover or focus); without any it shows today's spend as before.
 */
export function UsageLink() {
  const { data } = useBudgets({ poll: true });
  const statuses = shownBudgets(data?.providers ?? []);
  const icon = <ChartColumnBig className="size-4 text-muted-foreground" />;
  if (statuses.length === 0) {
    return (
      <BarLink to="/reports" exact={false} label="Usage">
        {icon}
        <span className="hidden sm:inline">Usage</span>
        <span className="hidden lg:inline">
          <TodaySpend />
        </span>
      </BarLink>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <BarLink to="/reports" exact={false} label={meterLabel(statuses)} className="shrink-0">
          {icon}
          <span className="hidden 2xl:inline">Usage</span>
          <TopBarBudgetMeters statuses={statuses} />
        </BarLink>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="block max-w-72">
        <BudgetMeterDetails statuses={statuses} />
      </TooltipContent>
    </Tooltip>
  );
}
