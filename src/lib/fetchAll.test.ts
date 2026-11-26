import { describe, expect, it, vi } from "vitest";
import { containsPattern, fetchAll, quoteFilterValue } from "./fetchAll";

/** Fake table that, like PostgREST, serves at most `pageSize` rows per request. */
function fakeTable(total: number) {
  const all = Array.from({ length: total }, (_, i) => ({ id: i + 1 }));
  return vi.fn(async (from: number, to: number) => ({
    data: all.slice(from, to + 1),
    error: null,
  }));
}

describe("fetchAll", () => {
  it("returns every row when the table is larger than one page", async () => {
    const page = fakeTable(2500);
    const rows = await fetchAll<{ id: number }>(page, 1000);
    expect(rows).toHaveLength(2500);
    expect(rows[0].id).toBe(1);
    expect(rows[2499].id).toBe(2500);
    expect(page).toHaveBeenCalledTimes(3);
  });

  it("requests one more page when the row count is an exact multiple", async () => {
    const page = fakeTable(2000);
    const rows = await fetchAll<{ id: number }>(page, 1000);
    expect(rows).toHaveLength(2000);
    expect(page).toHaveBeenCalledTimes(3); // third page is empty and ends the loop
  });

  it("handles an empty table", async () => {
    const rows = await fetchAll<{ id: number }>(fakeTable(0), 1000);
    expect(rows).toEqual([]);
  });

  it("passes inclusive ranges", async () => {
    const page = fakeTable(5);
    await fetchAll<{ id: number }>(page, 2);
    expect(page.mock.calls.map(([from, to]) => [from, to])).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });

  it("throws the first error instead of returning partial data", async () => {
    const page = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 1 }, { id: 2 }], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(fetchAll(page, 2)).rejects.toMatchObject({ message: "boom" });
  });
});

describe("containsPattern", () => {
  it("wraps the term in wildcards and quotes", () => {
    expect(containsPattern("  maria ")).toBe('"%maria%"');
  });

  it("keeps commas and parentheses inside the quoted literal", () => {
    // Unquoted, this would end the condition and start a new one.
    expect(containsPattern("a,b.eq.(x)")).toBe('"%a,b.eq.(x)%"');
  });

  it("escapes quotes and backslashes so the literal cannot be closed early", () => {
    expect(containsPattern('x" ,id.gt.0,y"')).toBe('"%x\\" ,id.gt.0,y\\"%"');
    expect(containsPattern("a\\b")).toBe('"%a\\\\b%"');
  });
});

describe("quoteFilterValue", () => {
  it("quotes and escapes an exact value", () => {
    expect(quoteFilterValue('o"brien')).toBe('"o\\"brien"');
  });
});
