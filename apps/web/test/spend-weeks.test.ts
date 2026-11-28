import { describe, expect, it } from "vitest";
import { monthRange, weeklySpend, weekStart } from "@/components/usage/weeks";

/** The days of a range, oldest first. */
function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); ) {
    out.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 86_400_000);
  }
  return out;
}

describe("monthRange", () => {
  it("runs from the 1st to the last day, leap years included", () => {
    expect(monthRange("2026-11-28")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthRange("2026-12-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2027-02-10")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });
});

describe("weekStart", () => {
  it("is the Monday on or before the day", () => {
    expect(weekStart("2026-11-28")).toBe("2026-11-23"); // a Saturday
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
    expect(weekStart("2026-11-29")).toBe("2026-11-23"); // the Sunday ends the week
    expect(weekStart("2026-11-01")).toBe("2026-10-26"); // the 1st is a Sunday
  });
});

describe("weeklySpend", () => {
  const days = daysOf("2026-11-01", "2026-11-30");
  const daily = days.map(() => 1);

  it("cuts weeks at the month's edges and adds up to the month", () => {
    const weeks = weeklySpend(days, daily, "2026-11-28");
    expect(weeks.map((w) => [w.from, w.to, w.costUsd])).toEqual([
      ["2026-11-01", "2026-11-01", 1],
      ["2026-11-02", "2026-11-08", 7],
      ["2026-11-09", "2026-11-15", 7],
      ["2026-11-16", "2026-11-22", 7],
      ["2026-11-23", "2026-11-29", 7],
      ["2026-11-30", "2026-11-30", 1],
    ]);
    expect(weeks.reduce((sum, w) => sum + w.costUsd, 0)).toBe(30);
  });

  it("marks the week today falls in", () => {
    const weeks = weeklySpend(days, daily, "2026-11-28");
    expect(weeks.filter((w) => w.current).map((w) => w.from)).toEqual(["2026-11-23"]);
  });

  it("marks no week when today is outside the month", () => {
    expect(weeklySpend(days, daily, "2026-12-15").some((w) => w.current)).toBe(false);
  });
});
