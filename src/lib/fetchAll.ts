// PostgREST caps every response at `max_rows` (1000 by default on Supabase), so
// a plain `.select()` over a whole table silently returns only the first page.
// Anything that must see EVERY row (backups, dashboard totals, dropdown sources)
// has to page through the table with `.range()`.

export const PAGE_SIZE = 1000;

interface PageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Reads every row a query matches by requesting consecutive ranges until a
 * short page is returned. The builder receives the inclusive row range and must
 * apply it with `.range(from, to)`. Give the query a stable `.order(...)` (for
 * example the primary key) so pages cannot overlap or skip rows.
 *
 * @example
 *   fetchAll<{ quantity: number }>((from, to) =>
 *     supabase.from("fish_catch").select("quantity").order("catch_id").range(from, to)
 *   );
 */
export async function fetchAll<T>(
  buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = PAGE_SIZE
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildPage(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

/**
 * Builds a `%term%` contains-pattern that is safe to embed in a PostgREST
 * `.or()` filter string. Commas and parentheses delimit conditions in that
 * syntax, so an unescaped search term could break the query or smuggle in extra
 * conditions. The pattern is double-quoted, which PostgREST treats as a single
 * literal; backslashes and quotes inside it are escaped. LIKE wildcards in the
 * term only widen the match, so they are left alone.
 */
export function containsPattern(term: string): string {
  const escaped = term.trim().replace(/[\\"]/g, (c) => `\\${c}`);
  return `"%${escaped}%"`;
}

/** Quotes an exact-match value for use inside an `.or()` filter string. */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}
