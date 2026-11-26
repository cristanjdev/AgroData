// Crop production grouping for the quarterly and annual crop reports.
//
// Pure functions with no Deno or Supabase imports, so they can be unit tested
// with vitest (see cropProduction.test.ts).
//
// Two rules keep the figures honest:
//  1. Harvest units are free text (kg, sacks, cavans, ...). Each unit is its own
//     group; adding kg to sacks would give a meaningless total and yield/ha.
//  2. Area is a property of the planting, not of each harvest. A planting
//     harvested in several batches contributes its area once per group, not
//     once per batch (which would inflate area and deflate yield per hectare).

export interface CropHarvest {
  planting_id: number;
  quantity_harvested: number;
  unit: string | null;
  area_planted: number;
  /** Extra fields that identify the group, e.g. barangay and crop. */
  keys: Record<string, string>;
}

export interface CropGroup {
  keys: Record<string, string>;
  unit: string;
  area: number;
  yield: number;
  avg: number;
}

/** Trimmed unit; blank counts as kg (same rule as the SQL statistics). */
export function normalizeUnit(unit: string | null | undefined): string {
  const u = (unit ?? "").trim();
  return u === "" ? "kg" : u;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Groups harvests by `keyFields` plus unit. Yield is summed per harvest; area
 * is summed once per distinct planting in the group.
 */
export function groupCropProduction(harvests: CropHarvest[], keyFields: string[]): CropGroup[] {
  const groups = new Map<
    string,
    { keys: Record<string, string>; unit: string; yield: number; areaByPlanting: Map<number, number> }
  >();

  for (const h of harvests) {
    const unit = normalizeUnit(h.unit);
    const id = [...keyFields.map((k) => h.keys[k] ?? ""), unit].join("\u0000");
    let g = groups.get(id);
    if (!g) {
      const keys: Record<string, string> = {};
      for (const k of keyFields) keys[k] = h.keys[k] ?? "";
      g = { keys, unit, yield: 0, areaByPlanting: new Map() };
      groups.set(id, g);
    }
    g.yield += Number(h.quantity_harvested ?? 0);
    g.areaByPlanting.set(h.planting_id, Number(h.area_planted ?? 0));
  }

  return [...groups.values()].map((g) => {
    const area = [...g.areaByPlanting.values()].reduce((s, a) => s + a, 0);
    return {
      keys: g.keys,
      unit: g.unit,
      area: round(area),
      yield: round(g.yield),
      avg: area > 0 ? round(g.yield / area) : 0,
    };
  });
}
