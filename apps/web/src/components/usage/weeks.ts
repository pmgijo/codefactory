import { shiftDay } from "./format";

/** First and last local day (YYYY-MM-DD) of the month `today` falls in. */
export function monthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const month = String(m).padStart(2, "0");
  return { from: `${y}-${month}-01`, to: `${y}-${month}-${String(last).padStart(2, "0")}` };
}

/** The Monday of the week `day` is in. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

export interface WeekSpend {
  /** First day of the week inside the month (the 1st for a week that began last month). */
  from: string;
  /** Last day of the week inside the month (the month's last day for a week that runs on). */
  to: string;
  costUsd: number;
  /** The week `today` falls in. */
  current: boolean;
}

/**
 * Weekly spend for a month: weeks run Monday to Sunday and are cut at the month's edges, so the
 * weeks always add up to the month. `days` and `daily` are aligned, as in a usage report.
 */
export function weeklySpend(days: string[], daily: number[], today: string): WeekSpend[] {
  const weeks = new Map<string, WeekSpend>();
  const thisWeek = weekStart(today);
  days.forEach((day, i) => {
    const key = weekStart(day);
    const week = weeks.get(key);
    if (week) {
      week.to = day;
      week.costUsd += daily[i] ?? 0;
    } else {
      weeks.set(key, { from: day, to: day, costUsd: daily[i] ?? 0, current: key === thisWeek });
    }
  });
  return [...weeks.values()];
}
