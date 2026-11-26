import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import {
  buildYieldTrend,
  fetchDashboardBreakdowns,
  fetchDashboardSummary,
  rowsForUnit,
  splitUnitTotals,
  unitsByRecords,
} from "./analytics";

const fmt = (n: number) => n.toFixed(2);

describe("splitUnitTotals", () => {
  it("never adds quantities recorded in different units", () => {
    const { primary, others } = splitUnitTotals(
      [
        { unit: "kg", total: 100, records: 5 },
        { unit: "pieces", total: 40, records: 2 },
      ],
      fmt
    );
    expect(primary).toBe("100.00 kg");
    expect(others).toBe("+ 40.00 pieces");
    expect(primary).not.toContain("140");
  });

  it("puts the most-recorded unit first, whatever its total", () => {
    const { primary, others } = splitUnitTotals(
      [
        { unit: "sacks", total: 900, records: 1 },
        { unit: "kg", total: 50, records: 8 },
        { unit: "cavans", total: 10, records: 1 },
      ],
      fmt
    );
    expect(primary).toBe("50.00 kg");
    expect(others).toBe("+ 10.00 cavans · 900.00 sacks");
  });

  it("shows zero with no secondary line when nothing is recorded", () => {
    expect(splitUnitTotals([], fmt)).toEqual({ primary: "0.00", others: null });
  });
});

describe("unitsByRecords / rowsForUnit", () => {
  const rows = [
    { name: "Marine (municipal)", unit: "kg", value: 30, records: 3 },
    { name: "Inland (municipal)", unit: "kg", value: 80, records: 2 },
    { name: "Marine (municipal)", unit: "pieces", value: 500, records: 4 },
  ];

  it("orders units by how many records use them", () => {
    // kg: 5 records, pieces: 4 records
    expect(unitsByRecords(rows)).toEqual(["kg", "pieces"]);
  });

  it("breaks record-count ties alphabetically", () => {
    expect(
      unitsByRecords([
        { unit: "sacks", records: 2 },
        { unit: "kg", records: 2 },
      ])
    ).toEqual(["kg", "sacks"]);
  });

  it("keeps only one unit's rows, largest first", () => {
    expect(rowsForUnit(rows, "kg").map((r) => r.value)).toEqual([80, 30]);
    expect(rowsForUnit(rows, "pieces")).toHaveLength(1);
  });
});

describe("buildYieldTrend", () => {
  const yieldRows = [
    { period: "2024", unit: "kg", value: 1000, records: 4 },
    { period: "2024", unit: "sacks", value: 20, records: 1 },
    { period: "2025", unit: "kg", value: 1500, records: 6 },
  ];
  const areaRows = [
    { period: "2023", value: 2 },
    { period: "2024", value: 3.5 },
    { period: "2025", value: 4 },
  ];

  it("plots yield for one unit only, alongside area", () => {
    expect(buildYieldTrend(yieldRows, areaRows, "kg")).toEqual([
      { period: "2023", yield: null, area: 2 },
      { period: "2024", yield: 1000, area: 3.5 },
      { period: "2025", yield: 1500, area: 4 },
    ]);
  });

  it("leaves a gap (null), not a zero, for years without a harvest in that unit", () => {
    const sacks = buildYieldTrend(yieldRows, areaRows, "sacks");
    expect(sacks.find((p) => p.period === "2025")?.yield).toBeNull();
    expect(sacks.find((p) => p.period === "2024")?.yield).toBe(20);
  });

  it("still plots area when no harvest has been recorded", () => {
    expect(buildYieldTrend([], areaRows, "").map((p) => p.area)).toEqual([2, 3.5, 4]);
  });
});

describe("dashboard RPC mapping", () => {
  beforeEach(() => rpc.mockReset());

  it("coerces numeric strings from PostgREST and keeps per-unit totals", async () => {
    rpc.mockResolvedValue({
      data: {
        farmer_count: "12",
        farm_count: 7,
        crop_count: 3,
        active_plantings: 2,
        total_area_planted: "10.50",
        animal_inventory: "40",
        total_yield: [{ unit: "kg", total: "250.00", records: 3 }],
        fish_catch: [
          { unit: "kg", total: 100, records: 5 },
          { unit: "pieces", total: 40, records: 2 },
        ],
        aquaculture_harvest: [],
      },
      error: null,
    });
    const s = await fetchDashboardSummary();
    expect(rpc).toHaveBeenCalledWith("dashboard_summary");
    expect(s.farmerCount).toBe(12);
    expect(s.totalAreaPlanted).toBe(10.5);
    expect(s.totalYield).toEqual([{ unit: "kg", total: 250, records: 3 }]);
    expect(s.fishCatch).toHaveLength(2);
    expect(s.aquacultureHarvest).toEqual([]);
  });

  it("labels fish catch subsectors and tolerates missing lists", async () => {
    rpc.mockResolvedValue({
      data: {
        fish_catch_by_subsector: [
          { name: "MARINE_MUNICIPAL", unit: "kg", total: 30, records: 3 },
          { name: "INLAND_MUNICIPAL", unit: "kg", total: 80, records: 2 },
        ],
      },
      error: null,
    });
    const b = await fetchDashboardBreakdowns();
    expect(b.fishCatchBySubsector.map((r) => r.name)).toEqual([
      "Marine (municipal)",
      "Inland (municipal)",
    ]);
    expect(b.yieldByCrop).toEqual([]);
    expect(b.areaTrend).toEqual([]);
  });

  it("surfaces an RPC error instead of showing zeros", async () => {
    rpc.mockResolvedValue({ data: null, error: new Error("function does not exist") });
    await expect(fetchDashboardSummary()).rejects.toThrow("function does not exist");
  });
});
