const storagePrefix = 'cockpit-columns-'
const sumTolerance = 0.01

/** Proportions of the table width the viewer chose, or undefined when they are missing, inconsistent or storage fails. */
export function storedColumnProportions(
  table: string,
  count: number,
): number[] | undefined {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(storagePrefix + table) ?? 'null',
    )
    return isProportions(value, count) ? value : undefined
  } catch {
    return undefined
  }
}

export function storeColumnProportions(table: string, proportions: number[]) {
  try {
    window.localStorage.setItem(
      storagePrefix + table,
      JSON.stringify(proportions),
    )
  } catch {
    // The widths then apply to this page only.
  }
}

function isProportions(value: unknown, count: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === count &&
    value.every(
      (part) => typeof part === 'number' && Number.isFinite(part) && part > 0,
    ) &&
    Math.abs(value.reduce((sum, part) => sum + part, 0) - 1) <= sumTolerance
  )
}
