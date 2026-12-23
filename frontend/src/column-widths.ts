const storagePrefix = 'cockpit-columns-'
const sumTolerance = 0.01
const characterWidth = 7.5
/** Headers are semibold and short, so wide letters count more. */
const headerCharacterWidth = 8.5
const cellPadding = 20
/** The sort icon of a header with its gaps. */
export const sortControl = 28

/** The width in CSS pixels at which a text stays on one line of a cell. */
export const textWidth = (text: string) =>
  text.length * characterWidth + cellPadding

/** The width at which a header, which wraps between its words, shows each of them in full. */
export const headerWidth = (label: string, sortable: boolean) =>
  Math.max(...label.split(/\s+/u).map(({ length }) => length)) *
    headerCharacterWidth +
  cellPadding +
  (sortable ? sortControl : 0)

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

/**
 * Keeps the proportions and raises every column that would fall below its
 * minimum width to it, taking the width from the wider columns in proportion.
 * Returns null when the minimums alone fill the container.
 */
export function effectiveProportions(
  proportions: readonly number[],
  width: number,
  minimums: readonly number[],
) {
  if (width <= 0) {
    return proportions
  }
  const floors = minimums.map((minimum) => minimum / width)
  const floorOf = (index: number) => floors[index] ?? 0
  if (floors.reduce((sum, floor) => sum + floor, 0) >= 1) {
    return null
  }
  const pinned = new Set<number>()
  const spread = () => {
    const free = proportions.reduce(
      (sum, part, index) => (pinned.has(index) ? sum : sum + part),
      0,
    )
    const room = [...pinned].reduce((left, index) => left - floorOf(index), 1)
    return proportions.map((part, index) =>
      pinned.has(index) ? floorOf(index) : (part * room) / free,
    )
  }
  const narrow = (widths: number[]) =>
    widths.flatMap((part, index) =>
      !pinned.has(index) && part < floorOf(index) ? [index] : [],
    )
  let result = spread()
  for (let below = narrow(result); below.length > 0; below = narrow(result)) {
    for (const index of below) {
      pinned.add(index)
    }
    result = spread()
  }
  return result
}
