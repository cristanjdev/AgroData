/**
 * PostgREST caps every response at `max_rows` (1000 by default on Supabase), so
 * a plain `.select()` over a whole table silently returns only the first page.
 * Reports and statistics must see every row, so they page through the table.
 *
 * `build` receives the inclusive row range and must apply it with
 * `.range(from, to)`. Give the query a stable `.order(...)` (e.g. the primary
 * key) so pages cannot overlap or skip rows.
 */
export const PAGE_SIZE = 1000;

export async function fetchAllRows<T = Record<string, unknown>>(
  build: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  pageSize = PAGE_SIZE
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}
