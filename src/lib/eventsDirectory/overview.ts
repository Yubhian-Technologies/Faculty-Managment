export interface OverviewSourceItem {
  eventKey: string;
  eventType: string;
  department: string;
  role: string;
}

export interface OverviewTableRow {
  eventType: string;
  department: string;
  participated: number;
  conducted: number;
  total: number;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

/**
 * Checks whether an event's date span overlaps an optional inclusive [filterFrom, filterTo] YYYY-MM-DD range.
 * Dateless or year-only entries are excluded when a specific date range filter is active.
 */
export function matchesDateRange(
  rawFrom: string,
  rawTo: string,
  filterFrom: string,
  filterTo: string,
): boolean {
  if (!filterFrom && !filterTo) return true;
  if (!ISO_DAY.test(rawFrom)) return false;

  const start = rawFrom.slice(0, 10);
  const parsedTo = ISO_DAY.test(rawTo) ? rawTo.slice(0, 10) : start;
  const end = parsedTo >= start ? parsedTo : start;

  if (filterFrom && end < filterFrom) return false;
  if (filterTo && start > filterTo) return false;
  return true;
}

/**
 * Aggregates filtered event rows into one summary row per (Event Type, Department),
 * counting distinct eventKeys for Participated and Conducted.
 */
export function buildOverviewRows(items: readonly OverviewSourceItem[]): OverviewTableRow[] {
  const buckets = new Map<
    string,
    {
      eventType: string;
      department: string;
      totalKeys: Set<string>;
      participatedKeys: Set<string>;
      conductedKeys: Set<string>;
    }
  >();

  for (const item of items) {
    const eventType = item.eventType || "-";
    const department = item.department || "-";
    const key = `${eventType}\0${department}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        eventType,
        department,
        totalKeys: new Set(),
        participatedKeys: new Set(),
        conductedKeys: new Set(),
      };
      buckets.set(key, bucket);
    }
    bucket.totalKeys.add(item.eventKey);
    if (item.role === "Participated") bucket.participatedKeys.add(item.eventKey);
    else if (item.role === "Conducted") bucket.conductedKeys.add(item.eventKey);
  }

  const deptTotals = new Map<string, Set<string>>();
  for (const item of items) {
    const department = item.department || "-";
    let set = deptTotals.get(department);
    if (!set) {
      set = new Set();
      deptTotals.set(department, set);
    }
    set.add(item.eventKey);
  }

  return Array.from(buckets.values(), (b) => ({
    eventType: b.eventType,
    department: b.department,
    participated: b.participatedKeys.size,
    conducted: b.conductedKeys.size,
    total: b.totalKeys.size,
  })).sort(
    (a, b) =>
      (deptTotals.get(b.department)?.size ?? 0) - (deptTotals.get(a.department)?.size ?? 0) ||
      a.department.localeCompare(b.department) ||
      b.total - a.total ||
      b.participated + b.conducted - (a.participated + a.conducted) ||
      a.eventType.localeCompare(b.eventType),
  );
}
