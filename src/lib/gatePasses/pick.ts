/**
 * The next selection when a period is tapped. The selection is always ONE continuous stretch:
 * tapping beside it grows it, tapping an end shrinks it, tapping inside cuts it there, and tapping a
 * period away from it starts a new stretch. Pure, so the form and its tests share it (the server re-checks every pass).
 */
export function nextPick(current: readonly number[], n: number): number[] {
  if (current.length === 0) return [n];
  const lo = Math.min(...current), hi = Math.max(...current);
  if (current.includes(n)) return n === lo || n === hi ? current.filter((x) => x !== n) : current.filter((x) => x <= n);
  if (n === lo - 1 || n === hi + 1) return [...current, n].sort((a, b) => a - b);
  return [n];
}
