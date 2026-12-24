import type {
  DataTableColumn,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'

const directions = { asc: 'ascending', desc: 'descending' } as const

/** The order the address names for one of the columns, or the given one. */
export function listOrder<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  search: string,
  fallback: DataTableOrder,
): DataTableOrder {
  const params = new URLSearchParams(search)
  const key = params.get('sort')
  const dir = params.get('dir') ?? 'asc'
  return key !== null &&
    columns.some((column) => column.key === key) &&
    Object.hasOwn(directions, dir)
    ? { key, direction: directions[dir as keyof typeof directions] }
    : fallback
}

/** Compares two rows by an order of the columns. */
export function comparisonOf<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  { key, direction }: DataTableOrder,
) {
  const compare = columns.find((column) => column.key === key)?.compare
  const sign = direction === 'descending' ? -1 : 1
  return (a: Row, b: Row) => sign * (compare?.(a, b) ?? 0)
}

/** The address of the page with the order of its list. */
export function orderedAddress(query: string, order: DataTableOrder) {
  const params = new URLSearchParams(query)
  params.set('sort', order.key)
  params.set('dir', order.direction === 'descending' ? 'desc' : 'asc')
  return `?${params}`
}
