import { describe, expect, it } from "vitest";
import { BACKUP_VERSION, PK, TABLES } from "./backup";

/**
 * Backup coverage is easy to break silently: adding a table to the schema
 * without adding it here means a backup quietly omits it and a restore loses
 * the data. These tests pin the invariants.
 */
describe("backup table coverage", () => {
  it("declares a primary key for every backed-up table", () => {
    for (const table of TABLES) {
      expect(PK[table], `missing primary key for "${table}"`).toBeTruthy();
    }
  });

  it("declares no primary keys for tables that are not backed up", () => {
    expect(Object.keys(PK).sort()).toEqual([...TABLES].sort());
  });

  it("contains no duplicate table entries", () => {
    expect(new Set(TABLES).size).toBe(TABLES.length);
  });

  it("covers every sector table added by migration 0006", () => {
    const required = [
      "livestock_species",
      "livestock_records",
      "fisherfolk",
      "fish_catch",
      "aquaculture_sites",
      "aquaculture_cycles",
    ];
    for (const table of required) {
      expect(TABLES, `sector table "${table}" is not backed up`).toContain(table);
    }
  });

  it("does not back up computed summaries, which are derived live", () => {
    for (const table of TABLES) {
      expect(table.endsWith("_statistics"), `"${table}" is derived data`).toBe(false);
    }
  });

  it("covers the reference catalogs added by migration 0014", () => {
    for (const table of ["measurement_units", "aquatic_species"]) {
      expect(TABLES, `reference catalog "${table}" is not backed up`).toContain(table);
    }
  });

  it("orders parents before their children so a restore satisfies foreign keys", () => {
    const order = (t: string) => TABLES.indexOf(t as (typeof TABLES)[number]);
    const parentChildPairs: [string, string][] = [
      ["user_roles", "users"],
      ["farmers", "farms"],
      ["farms", "farm_plots"],
      ["farm_plots", "planting_records"],
      ["planting_records", "harvest_inventory"],
      ["crops", "planting_records"],
      ["farmers", "livestock_records"],
      ["livestock_species", "livestock_records"],
      ["farmers", "fisherfolk"],
      ["fisherfolk", "fish_catch"],
      ["farmers", "aquaculture_sites"],
      ["aquaculture_sites", "aquaculture_cycles"],
    ];

    for (const [parent, child] of parentChildPairs) {
      expect(order(parent), `"${parent}" must be restored before "${child}"`).toBeLessThan(
        order(child)
      );
    }
  });

  it("uses a backup version that reflects sector coverage", () => {
    expect(BACKUP_VERSION).toBeGreaterThanOrEqual(2);
  });
});

describe("restoreBackup validation", () => {
  it("rejects files that are not AGRODATA backups", async () => {
    const { restoreBackup } = await import("./backup");
    await expect(
      restoreBackup({ app: "OTHER", version: 1, generatedAt: "", data: {} } as never)
    ).rejects.toThrow(/Invalid AGRODATA backup/);
  });

  it("rejects a table that is not a list of records", async () => {
    const { restoreBackup } = await import("./backup");
    await expect(
      restoreBackup({
        app: "AGRODATA",
        version: BACKUP_VERSION,
        generatedAt: "",
        data: { farmers: { farmer_id: 1 } },
      } as never)
    ).rejects.toThrow(/not a list of records/);
  });

  it("rejects rows that lack their primary key", async () => {
    const { restoreBackup } = await import("./backup");
    await expect(
      restoreBackup({
        app: "AGRODATA",
        version: BACKUP_VERSION,
        generatedAt: "",
        data: { farmers: [{ first_name: "A" }] },
      })
    ).rejects.toThrow(/without a "farmer_id"/);
  });
});
