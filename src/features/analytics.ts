import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/fetchAll";
import type { PeriodType } from "@/types/database";

// ---------------------------------------------------------------------------
// Dashboard. Every figure is computed in SQL (migration 0017), so the browser
// no longer downloads whole tables to add them up. Quantities that carry a
// unit (crop harvest, fish catch, aquaculture harvest) come back per unit and
// are never summed across units: 100 kg and 40 pieces stay two separate totals.
// ---------------------------------------------------------------------------

/** A quantity total for one unit, with the number of records behind it. */
export interface UnitTotal {
  unit: string;
  total: number;
  records: number;
}

export interface DashboardSummary {
  farmerCount: number;
  farmCount: number;
  cropCount: number;
  activePlantings: number;
  totalAreaPlanted: number;
  animalInventory: number;
  /** Most-recorded unit first. */
  totalYield: UnitTotal[];
  fishCatch: UnitTotal[];
  aquacultureHarvest: UnitTotal[];
}

export interface NamedValue {
  name: string;
  value: number;
}

/** A chart row for a quantity that has a unit. */
export interface UnitNamedValue extends NamedValue {
  unit: string;
  records: number;
}

export interface YieldTrendRow {
  period: string; // e.g. "2025"
  unit: string;
  value: number;
  records: number;
}

export interface YieldTrendPoint {
  period: string;
  /** Yield in the selected unit, or null for a year with no harvest in it. */
  yield: number | null;
  area: number;
}

export interface DashboardBreakdowns {
  yieldByCrop: UnitNamedValue[];
  areaByBarangay: NamedValue[];
  yieldTrend: YieldTrendRow[];
  areaTrend: { period: string; value: number }[];
  livestockBySpecies: NamedValue[];
  fishCatchBySubsector: UnitNamedValue[];
  aquacultureBySpecies: UnitNamedValue[];
}

type Json = Record<string, unknown>;

// PostgREST returns numeric and bigint values as JSON numbers or strings
// depending on size, so every figure is coerced with Number().
const num = (v: unknown) => Number(v ?? 0);
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

const toUnitTotals = (v: unknown): UnitTotal[] =>
  list(v).map((r) => ({ unit: String(r.unit), total: num(r.total), records: num(r.records) }));

const toNamed = (v: unknown): NamedValue[] =>
  list(v).map((r) => ({ name: String(r.name), value: num(r.total) }));

const toUnitNamed = (v: unknown, label: (name: string) => string = (n) => n): UnitNamedValue[] =>
  list(v).map((r) => ({
    name: label(String(r.name)),
    unit: String(r.unit),
    value: num(r.total),
    records: num(r.records),
  }));

export const subsectorLabel = (s: string) =>
  s === "MARINE_MUNICIPAL" ? "Marine (municipal)" : "Inland (municipal)";

export async function fetchDashboardSummary(): Promise<DashboardSummary> {
  const { data, error } = await supabase.rpc("dashboard_summary");
  if (error) throw error;
  const d = (data ?? {}) as Json;
  return {
    farmerCount: num(d.farmer_count),
    farmCount: num(d.farm_count),
    cropCount: num(d.crop_count),
    activePlantings: num(d.active_plantings),
    totalAreaPlanted: num(d.total_area_planted),
    animalInventory: num(d.animal_inventory),
    totalYield: toUnitTotals(d.total_yield),
    fishCatch: toUnitTotals(d.fish_catch),
    aquacultureHarvest: toUnitTotals(d.aquaculture_harvest),
  };
}

export async function fetchDashboardBreakdowns(): Promise<DashboardBreakdowns> {
  const { data, error } = await supabase.rpc("dashboard_breakdowns");
  if (error) throw error;
  const d = (data ?? {}) as Json;
  return {
    yieldByCrop: toUnitNamed(d.yield_by_crop),
    areaByBarangay: toNamed(d.area_by_barangay),
    yieldTrend: list(d.yield_trend).map((r) => ({
      period: String(r.period),
      unit: String(r.unit),
      value: num(r.total),
      records: num(r.records),
    })),
    areaTrend: list(d.area_trend).map((r) => ({ period: String(r.period), value: num(r.total) })),
    livestockBySpecies: toNamed(d.livestock_by_species),
    fishCatchBySubsector: toUnitNamed(d.fish_catch_by_subsector, subsectorLabel),
    aquacultureBySpecies: toUnitNamed(d.aquaculture_by_species),
  };
}

/**
 * The units present in a set of unit-tagged rows, the most-recorded first
 * (ties alphabetical). The first one is the sensible default to chart.
 */
export function unitsByRecords(rows: { unit: string; records: number }[]): string[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.unit, (counts.get(r.unit) ?? 0) + r.records);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([unit]) => unit);
}

/** The rows of one unit, largest value first. */
export function rowsForUnit<T extends { unit: string; value: number }>(rows: T[], unit: string): T[] {
  return rows.filter((r) => r.unit === unit).sort((a, b) => b.value - a.value);
}

/**
 * Joins the yearly area series with the yearly yield in one unit. Years that
 * have planting but no harvest in that unit get a null yield (a gap in the
 * line), not a misleading zero.
 */
export function buildYieldTrend(
  yieldRows: YieldTrendRow[],
  areaRows: { period: string; value: number }[],
  unit: string
): YieldTrendPoint[] {
  const yieldByYear = new Map(
    yieldRows.filter((r) => r.unit === unit).map((r) => [r.period, r.value])
  );
  const areaByYear = new Map(areaRows.map((r) => [r.period, r.value]));
  const years = new Set([...yieldByYear.keys(), ...areaByYear.keys()]);
  return [...years].sort().map((period) => ({
    period,
    yield: yieldByYear.get(period) ?? null,
    area: areaByYear.get(period) ?? 0,
  }));
}

/**
 * Splits per-unit totals for a stat card: the most-recorded unit is the
 * headline and the rest become a secondary line, e.g.
 * { primary: "1,250.00 kg", others: "+ 40.00 pieces" }.
 */
export function splitUnitTotals(
  totals: UnitTotal[],
  format: (n: number) => string
): { primary: string; others: string | null } {
  if (totals.length === 0) return { primary: format(0), others: null };
  const [first, ...rest] = [...totals].sort(
    (a, b) => b.records - a.records || a.unit.localeCompare(b.unit)
  );
  return {
    primary: `${format(first.total)} ${first.unit}`,
    others: rest.length ? `+ ${rest.map((t) => `${format(t.total)} ${t.unit}`).join(" · ")}` : null,
  };
}

// ---------------------------------------------------------------------------
// Statistical summaries. These are not stored: each is computed on demand by a
// SQL aggregation function (migration 0016) that runs under the caller's Row
// Level Security, so the figures always reflect the current records.
// ---------------------------------------------------------------------------

export interface CropStatistic {
  crop_id: number;
  crop_name: string;
  barangay: string | null;
  /** Harvest unit. Each unit is its own row; totals are never mixed across units. */
  unit: string;
  period_start: string;
  period_end: string;
  total_area_planted: number;
  total_yield: number;
  average_yield_per_hectare: number;
  farmer_count: number;
}

export interface LivestockStatistic {
  species_id: number;
  species_name: string;
  category: string;
  barangay: string | null;
  period_start: string;
  period_end: string;
  total_inventory: number;
  total_births: number;
  total_deaths: number;
  total_disposed: number;
  total_production: number;
}

export interface FisheriesStatistic {
  subsector: string;
  species_name: string;
  unit: string;
  period_start: string;
  period_end: string;
  total_catch: number;
  catch_records: number;
}

export interface AquacultureStatistic {
  species_name: string;
  site_type: string | null;
  unit: string;
  period_start: string;
  period_end: string;
  total_stocked: number;
  total_harvested: number;
  active_cycles: number;
  harvested_cycles: number;
  lost_cycles: number;
}

/**
 * Calls one of the statistics SQL functions and coerces numeric columns.
 * PostgREST returns `numeric` and `bigint` values as JSON numbers or strings
 * depending on size, so they are normalised here.
 */
async function fetchStatistics<T>(
  fn: string,
  periodType: PeriodType,
  numericKeys: (keyof T)[]
): Promise<T[]> {
  const rows = await fetchAll<Record<string, unknown>>((from, to) =>
    supabase.rpc(fn, { p_period: periodType }).range(from, to)
  );
  return rows.map((row) => {
    const out = { ...row } as Record<string, unknown>;
    for (const key of numericKeys) out[key as string] = Number(out[key as string] ?? 0);
    return out as T;
  });
}

export function fetchCropStatistics(periodType: PeriodType): Promise<CropStatistic[]> {
  return fetchStatistics<CropStatistic>("crop_statistics", periodType, [
    "crop_id",
    "total_area_planted",
    "total_yield",
    "average_yield_per_hectare",
    "farmer_count",
  ]);
}

export function fetchLivestockStatistics(periodType: PeriodType): Promise<LivestockStatistic[]> {
  return fetchStatistics<LivestockStatistic>("livestock_statistics", periodType, [
    "species_id",
    "total_inventory",
    "total_births",
    "total_deaths",
    "total_disposed",
    "total_production",
  ]);
}

export function fetchFisheriesStatistics(periodType: PeriodType): Promise<FisheriesStatistic[]> {
  return fetchStatistics<FisheriesStatistic>("fisheries_statistics", periodType, [
    "total_catch",
    "catch_records",
  ]);
}

export function fetchAquacultureStatistics(
  periodType: PeriodType
): Promise<AquacultureStatistic[]> {
  return fetchStatistics<AquacultureStatistic>("aquaculture_statistics", periodType, [
    "total_stocked",
    "total_harvested",
    "active_cycles",
    "harvested_cycles",
    "lost_cycles",
  ]);
}
