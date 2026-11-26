import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/fetchAll";

// Order matters for restore (parents before children). Covers every sector:
// crops, livestock/poultry, fisheries, and aquaculture, plus the reference
// catalogs and the audit trail. Statistical summaries are not stored; they are
// computed live from these tables.
export const TABLES = [
  "user_roles",
  "users",
  "measurement_units",
  "aquatic_species",
  "farmers",
  "crops",
  "farms",
  "farm_plots",
  "planting_records",
  "harvest_inventory",
  "livestock_species",
  "livestock_records",
  "fisherfolk",
  "fish_catch",
  "aquaculture_sites",
  "aquaculture_cycles",
  "audit_logs",
] as const;

export type TableName = (typeof TABLES)[number];

export const PK: Record<TableName, string> = {
  user_roles: "role_id",
  users: "user_id",
  measurement_units: "unit_id",
  aquatic_species: "aqua_species_id",
  farmers: "farmer_id",
  crops: "crop_id",
  farms: "farm_id",
  farm_plots: "plot_id",
  planting_records: "planting_id",
  harvest_inventory: "inventory_id",
  livestock_species: "species_id",
  livestock_records: "record_id",
  fisherfolk: "fisherfolk_id",
  fish_catch: "catch_id",
  aquaculture_sites: "site_id",
  aquaculture_cycles: "cycle_id",
  audit_logs: "log_id",
};

/**
 * Backup format version.
 *  1 = crop-era tables only.
 *  2 = adds livestock/poultry, fisheries, aquaculture, and sector statistics.
 *  3 = adds aquaculture_statistics (migration 0012).
 *  4 = adds measurement_units and aquatic_species catalogs (migration 0014).
 *  5 = drops the stored *_statistics summaries (migration 0016); older files that
 *      contain them still restore, and those tables are ignored.
 * Older files still restore: absent tables are simply reported as 0 rows.
 */
export const BACKUP_VERSION = 5;

export interface BackupFile {
  app: "AGRODATA";
  version: number;
  generatedAt: string;
  data: Record<string, unknown[]>;
}

export async function exportBackup(): Promise<BackupFile> {
  const data: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    // Page through each table: a single select is capped at 1000 rows, which
    // would silently truncate the backup of any larger table.
    data[table] = await fetchAll<unknown>((from, to) =>
      supabase.from(table).select("*").order(PK[table]).range(from, to)
    );
  }
  return {
    app: "AGRODATA",
    version: BACKUP_VERSION,
    generatedAt: new Date().toISOString(),
    data,
  };
}

export function downloadBackup(backup: BackupFile) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `agrodata-backup-${backup.generatedAt.slice(0, 19).replace(/[:T]/g, "-")}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface RestoreResult {
  restored: Record<string, number>;
}

/**
 * Restores records from a backup file via the `restore_backup` database
 * function. Rows are upserted by primary key so relationships are preserved,
 * and identity sequences are resynced so future inserts don't collide. The whole
 * restore runs in a single transaction: if any table fails, nothing is changed.
 * Existing records with matching IDs are updated.
 */
export async function restoreBackup(backup: BackupFile): Promise<RestoreResult> {
  if (backup?.app !== "AGRODATA" || !backup.data || typeof backup.data !== "object") {
    throw new Error("Invalid AGRODATA backup file.");
  }

  // Validate shape up front so a malformed file is rejected before it is sent.
  const payload: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    const rows = backup.data[table];
    if (rows === undefined) continue;
    if (!Array.isArray(rows) || rows.some((r) => r === null || typeof r !== "object")) {
      throw new Error(`Backup table "${table}" is not a list of records.`);
    }
    if (rows.length > 0 && rows.some((r) => !((PK[table] as string) in (r as object)))) {
      throw new Error(`Backup table "${table}" has rows without a "${PK[table]}" value.`);
    }
    payload[table] = rows;
  }

  const { data, error } = await supabase.rpc("restore_backup", { p_data: payload });
  if (error) throw new Error(`Restore failed and was rolled back: ${error.message}`);

  const counts = (data ?? {}) as Record<string, number>;
  const restored: Record<string, number> = {};
  for (const table of TABLES) restored[table] = counts[table] ?? 0;
  return { restored };
}

export async function parseBackupFile(file: File): Promise<BackupFile> {
  const text = await file.text();
  let parsed: BackupFile;
  try {
    parsed = JSON.parse(text) as BackupFile;
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }
  if (parsed?.app !== "AGRODATA") {
    throw new Error("This does not look like an AGRODATA backup file.");
  }
  return parsed;
}
