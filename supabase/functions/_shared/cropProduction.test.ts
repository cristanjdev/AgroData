import { describe, expect, it } from "vitest";
import { groupCropProduction, normalizeUnit, type CropHarvest } from "./cropProduction";

const h = (
  planting_id: number,
  quantity_harvested: number,
  unit: string | null,
  area_planted: number,
  crop = "Rice",
  barangay = "Poblacion"
): CropHarvest => ({ planting_id, quantity_harvested, unit, area_planted, keys: { crop, barangay } });

describe("groupCropProduction", () => {
  it("counts a planting's area once even when it is harvested in several batches", () => {
    const [g] = groupCropProduction(
      [h(1, 100, "kg", 2), h(1, 150, "kg", 2), h(1, 50, "kg", 2)],
      ["barangay", "crop"]
    );
    expect(g.area).toBe(2); // not 6
    expect(g.yield).toBe(300);
    expect(g.avg).toBe(150); // not 50
  });

  it("keeps each unit in its own group instead of adding them", () => {
    const groups = groupCropProduction([h(1, 100, "kg", 2), h(2, 12, "sacks", 1)], ["crop"]);
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.unit === "kg")?.yield).toBe(100);
    expect(groups.find((g) => g.unit === "sacks")?.yield).toBe(12);
  });

  it("gives a planting harvested in two units its area in both groups", () => {
    const groups = groupCropProduction([h(1, 100, "kg", 2), h(1, 5, "sacks", 2)], ["crop"]);
    expect(groups.map((g) => g.area)).toEqual([2, 2]);
    expect(groups.find((g) => g.unit === "sacks")?.avg).toBe(2.5);
  });

  it("separates groups by every key field", () => {
    const groups = groupCropProduction(
      [h(1, 10, "kg", 1, "Rice", "A"), h(2, 20, "kg", 1, "Rice", "B"), h(3, 30, "kg", 1, "Corn", "A")],
      ["barangay", "crop"]
    );
    expect(groups).toHaveLength(3);
  });

  it("treats trimmed and blank units as the same unit", () => {
    const groups = groupCropProduction(
      [h(1, 10, "kg", 1), h(2, 20, " kg ", 1), h(3, 30, "", 1), h(4, 5, null, 1)],
      ["crop"]
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ unit: "kg", yield: 65, area: 4 });
  });

  it("reports zero yield per hectare when no area is recorded", () => {
    expect(groupCropProduction([h(1, 10, "kg", 0)], ["crop"])[0].avg).toBe(0);
  });
});

describe("normalizeUnit", () => {
  it("trims, and defaults blank to kg", () => {
    expect(normalizeUnit("  sacks ")).toBe("sacks");
    expect(normalizeUnit("")).toBe("kg");
    expect(normalizeUnit(null)).toBe("kg");
  });
});
