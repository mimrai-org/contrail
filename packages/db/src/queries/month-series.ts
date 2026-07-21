/**
 * Helpers for pivoting sparse (month, count) pairs into dense arrays over a
 * shared month axis.
 *
 * ClickHouse returns one row per month a route/airline actually flew; a month
 * with zero flights simply has no row. The render payload wants the zeros —
 * a slider or a line chart needs every month present and aligned — so the
 * query layer densifies here, once, instead of every component re-deriving
 * the axis.
 */

/** Inclusive list of "YYYY-MM" labels from `from` to `to`. */
export function monthRange(from: string, to: string): string[] {
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  if (!fromYear || !fromMonth || !toYear || !toMonth) {
    throw new RangeError(`month range endpoints must be YYYY-MM, got ${from}..${to}`);
  }
  const months: string[] = [];
  for (let y = fromYear, m = fromMonth; y < toYear || (y === toYear && m <= toMonth); ) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

/** Densifies sparse [month, count] pairs onto `axis`, zero-filling gaps. */
export function denseSeries(
  axis: string[],
  pairs: [string, number][],
): number[] {
  const byMonth = new Map(pairs);
  return axis.map((month) => byMonth.get(month) ?? 0);
}
