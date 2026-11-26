import { supabase } from "@/lib/supabase";
import { containsPattern, fetchAll } from "@/lib/fetchAll";
import type { Crop } from "@/types/database";

export interface CropInput {
  crop_name: string;
  crop_category: string | null;
  expected_harvest_days: number | null;
}

export interface CropFilters {
  category?: string | "ALL";
}

export interface CropPage {
  rows: Crop[];
  total: number;
}

export async function fetchDistinctCropCategories(): Promise<string[]> {
  const data = await fetchAll<{ crop_category: string }>((from, to) =>
    supabase
      .from("crops")
      .select("crop_category")
      .not("crop_category", "is", null)
      .order("crop_id")
      .range(from, to)
  );
  const unique = Array.from(
    new Set(data.map((d) => d.crop_category?.trim()).filter(Boolean))
  );
  return unique.sort();
}

export async function fetchCrops(
  search = "",
  page = 1,
  pageSize = 12,
  filters: CropFilters = {}
): Promise<CropPage> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  let query = supabase
    .from("crops")
    .select("*", { count: "exact" })
    .order("crop_name");

  if (search.trim()) {
    const term = containsPattern(search);
    query = query.or(`crop_name.ilike.${term},crop_category.ilike.${term}`);
  }

  if (filters.category && filters.category !== "ALL") {
    query = query.eq("crop_category", filters.category);
  }

  query = query.range(from, to);

  const { data, error, count } = await query;
  if (error) throw error;
  return { rows: (data as Crop[]) ?? [], total: count ?? 0 };
}

export async function createCrop(input: CropInput): Promise<Crop> {
  const { data, error } = await supabase.from("crops").insert(input).select().single();
  if (error) throw error;
  return data as Crop;
}

export async function updateCrop(id: number, input: CropInput): Promise<Crop> {
  const { data, error } = await supabase
    .from("crops")
    .update(input)
    .eq("crop_id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Crop;
}

export async function deleteCrop(id: number): Promise<void> {
  const { error } = await supabase.from("crops").delete().eq("crop_id", id);
  if (error) throw error;
}
